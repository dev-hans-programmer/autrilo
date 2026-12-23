import { randomUUID } from "node:crypto";

import type {
  Application,
  ApplicationRegistration,
  ApplicationVersion,
  ControlPlaneRepository,
  CreateDatasetRecord,
  CreateEnvironmentRecord,
  CreateOrganizationRecord,
  CreateProjectRecord,
  Dataset,
  DatasetIdentity,
  DatasetPublication,
  DatasetScope,
  DatasetVersion,
  Environment,
  Organization,
  Project,
  PublishDatasetRecord,
  PublishWorkflowRecord,
  RegisterApplicationRecord,
  Run,
  RunArtifact,
  RunAttempt,
  RunCreation,
  RunConfiguration,
  RunDispatch,
  RunExecutionDetails,
  RunScope,
  RunSnapshot,
  RunStepResult,
  CreateRunRecord,
  UpdateWorkflowDraftRecord,
  UpdateDatasetDraftRecord,
  Workflow,
  WorkflowIdentity,
  WorkflowPublication,
  WorkflowScope,
  WorkflowVersion,
  CreateWorkflowRecord,
} from "@autrilo/domain";
import { DomainError } from "@autrilo/domain";
import type {
  InvitationPreview,
  InvitedRegistrationRecord,
  MemberView,
  OrganizationInvitation,
  OrganizationMembership,
  OrganizationQuota,
  ProjectMembership,
  RegistrationRecord,
  RetentionPolicy,
  SecurityAuditEvent,
  SecurityOrganization,
  SecurityRepository,
  Session,
  User,
  VaultSecret,
} from "@autrilo/security";
import { SecurityError } from "@autrilo/security";
import { persistedRecorderStateSchema, type PersistedRecorderState } from "@autrilo/contracts";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import {
  applicationVersions,
  applications,
  auditEvents,
  datasets,
  datasetVersions,
  environments,
  organizations,
  organizationMemberships,
  organizationInvitations,
  organizationQuotas,
  outboxEvents,
  projects,
  projectMemberships,
  recorderSessionStates,
  runArtifacts,
  runConfigurations,
  runAttempts,
  runs,
  runSnapshots,
  runStepResults,
  retentionPolicies,
  schema,
  securityAuditEvents,
  userSessions,
  users,
  vaultSecrets,
  workflows,
  workflowVersions,
} from "./schema.js";

export interface PostgresRepositoryOptions {
  connectionString: string;
  maxConnections?: number | undefined;
  connectionTimeoutMillis?: number | undefined;
}

export class PostgresControlPlaneRepository implements ControlPlaneRepository, SecurityRepository {
  private readonly pool: Pool;
  private readonly database: NodePgDatabase<typeof schema>;

  constructor(options: PostgresRepositoryOptions) {
    this.pool = new Pool({
      connectionString: options.connectionString,
      max: options.maxConnections ?? 10,
      connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
      idleTimeoutMillis: 30_000,
    });
    this.database = drizzle({ client: this.pool, schema });
  }

  async appendSecurityAudit(event: SecurityAuditEvent): Promise<void> {
    await this.database.insert(securityAuditEvents).values(toSecurityAuditRow(event));
  }

  async register(record: RegistrationRecord): Promise<void> {
    try {
      await this.database.transaction(async (transaction) => {
        await transaction.insert(users).values(toUserRow(record.user));
        await transaction.insert(organizations).values(toOrganizationRow(record.organization));
        await transaction.insert(projects).values(toProjectRow(record.project));
        await transaction.insert(organizationMemberships).values({
          organizationId: record.organization.id,
          userId: record.user.id,
          role: "owner",
          createdAt: new Date(record.organization.createdAt),
          updatedAt: new Date(record.organization.createdAt),
        });
        await transaction.insert(projectMemberships).values({
          organizationId: record.organization.id,
          projectId: record.project.id,
          userId: record.user.id,
          role: "admin",
          createdAt: new Date(record.project.createdAt),
          updatedAt: new Date(record.project.createdAt),
        });
        await transaction.insert(organizationQuotas).values({
          organizationId: record.organization.id,
          updatedAt: new Date(record.organization.createdAt),
        });
        await transaction.insert(retentionPolicies).values({
          organizationId: record.organization.id,
          projectId: record.project.id,
          updatedBy: record.user.id,
          updatedAt: new Date(record.project.createdAt),
        });
        await transaction.insert(userSessions).values(toSessionRow(record.session));
        await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(record.auditEvent));
      });
    } catch (error) {
      throw mapDatabaseError(error, "Email, organization slug or project slug already exists");
    }
  }

  async registerWithInvitation(record: InvitedRegistrationRecord): Promise<string> {
    try {
      return await this.database.transaction(async (transaction) => {
        const rows = await transaction
          .select()
          .from(organizationInvitations)
          .where(eq(organizationInvitations.tokenHash, record.invitationTokenHash))
          .limit(1)
          .for("update");
        const invitation = rows[0] ? fromInvitationRow(rows[0]) : null;
        assertPersistedInvitation(invitation, record.user.email);
        await transaction.insert(users).values(toUserRow(record.user));
        await transaction.insert(userSessions).values(toSessionRow(record.session));
        await transaction.insert(organizationMemberships).values({
          organizationId: invitation.organizationId,
          userId: record.user.id,
          role: invitation.organizationRole,
          createdAt: new Date(record.user.createdAt),
          updatedAt: new Date(record.user.createdAt),
        });
        for (const project of invitation.projectRoles) {
          await transaction.insert(projectMemberships).values({
            organizationId: invitation.organizationId,
            projectId: project.projectId,
            userId: record.user.id,
            role: project.role,
            createdAt: new Date(record.user.createdAt),
            updatedAt: new Date(record.user.createdAt),
          });
        }
        await transaction
          .update(organizationInvitations)
          .set({ acceptedAt: new Date(record.user.createdAt), acceptedBy: record.user.id })
          .where(eq(organizationInvitations.id, invitation.id));
        await transaction.insert(securityAuditEvents).values([
          toSecurityAuditRow(record.auditEvent),
          toSecurityAuditRow({
            ...record.auditEvent,
            id: randomUUID(),
            action: "invitation.accepted",
            resourceType: "invitation",
            resourceId: invitation.id,
            data: { registration: true },
          }),
        ]);
        return invitation.organizationId;
      });
    } catch (error) {
      if (error instanceof SecurityError) throw error;
      throw mapDatabaseError(error, "Email already exists");
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const rows = await this.database.select().from(users).where(eq(users.email, email)).limit(1);
    return rows[0] ? fromUserRow(rows[0]) : null;
  }

  async createSession(session: Session, auditEvent: SecurityAuditEvent): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction.insert(userSessions).values(toSessionRow(session));
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async findSession(tokenHashValue: string): Promise<{ session: Session; user: User } | null> {
    const rows = await this.database
      .select({ session: userSessions, user: users })
      .from(userSessions)
      .innerJoin(users, eq(users.id, userSessions.userId))
      .where(eq(userSessions.tokenHash, tokenHashValue))
      .limit(1);
    return rows[0]
      ? { session: fromSessionRow(rows[0].session), user: fromUserRow(rows[0].user) }
      : null;
  }

  async findSessionById(sessionId: string): Promise<Session | null> {
    const rows = await this.database
      .select()
      .from(userSessions)
      .where(eq(userSessions.id, sessionId))
      .limit(1);
    return rows[0] ? fromSessionRow(rows[0]) : null;
  }

  async touchSession(sessionId: string, seenAt: string): Promise<void> {
    await this.database
      .update(userSessions)
      .set({ lastSeenAt: new Date(seenAt) })
      .where(eq(userSessions.id, sessionId));
  }

  async revokeSession(
    sessionId: string,
    at: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .update(userSessions)
        .set({ revokedAt: new Date(at) })
        .where(eq(userSessions.id, sessionId));
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async listUserOrganizations(userId: string): Promise<SecurityOrganization[]> {
    const rows = await this.database
      .select({ organization: organizations, role: organizationMemberships.role })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .where(eq(organizationMemberships.userId, userId))
      .orderBy(asc(organizations.createdAt));
    return rows.map(({ organization, role }) => ({
      ...fromOrganizationRow(organization),
      role: role as SecurityOrganization["role"],
    }));
  }

  async listAccessibleProjectIds(organizationId: string, userId: string): Promise<string[] | null> {
    const organization = await this.getOrganizationMembership(organizationId, userId);
    if (!organization) return [];
    if (organization.role !== "member") return null;
    const rows = await this.database
      .select({ projectId: projectMemberships.projectId })
      .from(projectMemberships)
      .where(
        and(
          eq(projectMemberships.organizationId, organizationId),
          eq(projectMemberships.userId, userId),
        ),
      );
    return rows.map((row) => row.projectId);
  }

  async addOrganizationOwner(organizationId: string, userId: string, at: string): Promise<void> {
    await this.database.insert(organizationMemberships).values({
      organizationId,
      userId,
      role: "owner",
      createdAt: new Date(at),
      updatedAt: new Date(at),
    });
  }

  async getOrganizationMembership(
    organizationId: string,
    userId: string,
  ): Promise<OrganizationMembership | null> {
    const rows = await this.database
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row
      ? {
          ...row,
          role: row.role as OrganizationMembership["role"],
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        }
      : null;
  }

  async countOrganizationOwners(organizationId: string): Promise<number> {
    const rows = await this.database
      .select({ count: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, "owner"),
        ),
      );
    return rows[0]?.count ?? 0;
  }

  async getProjectMembership(
    organizationId: string,
    projectId: string,
    userId: string,
  ): Promise<ProjectMembership | null> {
    const rows = await this.database
      .select()
      .from(projectMemberships)
      .where(
        and(
          eq(projectMemberships.organizationId, organizationId),
          eq(projectMemberships.projectId, projectId),
          eq(projectMemberships.userId, userId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row
      ? {
          ...row,
          role: row.role as ProjectMembership["role"],
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        }
      : null;
  }

  async projectExists(organizationId: string, projectId: string): Promise<boolean> {
    const rows = await this.database
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
      .limit(1);
    return Boolean(rows[0]);
  }

  async createInvitation(
    invitation: OrganizationInvitation,
    auditEvent: SecurityAuditEvent,
  ): Promise<OrganizationInvitation> {
    await this.database.transaction(async (transaction) => {
      await transaction.insert(organizationInvitations).values(toInvitationRow(invitation));
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
    return invitation;
  }

  async getInvitationByTokenHash(tokenHashValue: string): Promise<OrganizationInvitation | null> {
    const rows = await this.database
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.tokenHash, tokenHashValue))
      .limit(1);
    return rows[0] ? fromInvitationRow(rows[0]) : null;
  }

  async getInvitationPreview(tokenHashValue: string): Promise<InvitationPreview | null> {
    const rows = await this.database
      .select({ invitation: organizationInvitations, organization: organizations })
      .from(organizationInvitations)
      .innerJoin(organizations, eq(organizations.id, organizationInvitations.organizationId))
      .where(eq(organizationInvitations.tokenHash, tokenHashValue))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const invitation = fromInvitationRow(row.invitation);
    const projectIds = invitation.projectRoles.map((item) => item.projectId);
    const projectRows = projectIds.length
      ? await this.database
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(
            and(
              eq(projects.organizationId, invitation.organizationId),
              inArray(projects.id, projectIds),
            ),
          )
      : [];
    return {
      organizationId: invitation.organizationId,
      organizationName: row.organization.name,
      email: invitation.email,
      organizationRole: invitation.organizationRole,
      projectRoles: invitation.projectRoles.map((item) => ({
        ...item,
        projectName:
          projectRows.find((candidate) => candidate.id === item.projectId)?.name ?? "Project",
      })),
      expiresAt: invitation.expiresAt,
      status: invitationStatus(invitation),
    };
  }

  async listInvitations(organizationId: string): Promise<OrganizationInvitation[]> {
    const rows = await this.database
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.organizationId, organizationId))
      .orderBy(sql`${organizationInvitations.createdAt} desc`);
    return rows.map(fromInvitationRow);
  }

  async rotateInvitation(
    organizationId: string,
    invitationId: string,
    tokenHashValue: string,
    expiresAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const updated = await transaction
        .update(organizationInvitations)
        .set({ tokenHash: tokenHashValue, expiresAt: new Date(expiresAt), revokedAt: null })
        .where(
          and(
            eq(organizationInvitations.organizationId, organizationId),
            eq(organizationInvitations.id, invitationId),
            sql`${organizationInvitations.acceptedAt} is null`,
          ),
        )
        .returning({ id: organizationInvitations.id });
      if (!updated[0]) throw new SecurityError("NOT_FOUND", "Pending invitation not found");
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async revokeInvitation(
    organizationId: string,
    invitationId: string,
    revokedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const updated = await transaction
        .update(organizationInvitations)
        .set({ revokedAt: new Date(revokedAt) })
        .where(
          and(
            eq(organizationInvitations.organizationId, organizationId),
            eq(organizationInvitations.id, invitationId),
            sql`${organizationInvitations.acceptedAt} is null`,
          ),
        )
        .returning({ id: organizationInvitations.id });
      if (!updated[0]) throw new SecurityError("NOT_FOUND", "Pending invitation not found");
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async acceptInvitation(
    tokenHashValue: string,
    userId: string,
    email: string,
    acceptedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<string> {
    return this.database.transaction(async (transaction) => {
      const rows = await transaction
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.tokenHash, tokenHashValue))
        .limit(1)
        .for("update");
      const invitation = rows[0] ? fromInvitationRow(rows[0]) : null;
      if (invitation?.acceptedBy === userId) return invitation.organizationId;
      assertPersistedInvitation(invitation, email);
      const timestamp = new Date(acceptedAt);
      await transaction
        .insert(organizationMemberships)
        .values({
          organizationId: invitation.organizationId,
          userId,
          role: invitation.organizationRole,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .onConflictDoUpdate({
          target: [organizationMemberships.organizationId, organizationMemberships.userId],
          set: { role: invitation.organizationRole, updatedAt: timestamp },
        });
      for (const project of invitation.projectRoles) {
        await transaction
          .insert(projectMemberships)
          .values({
            organizationId: invitation.organizationId,
            projectId: project.projectId,
            userId,
            role: project.role,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .onConflictDoUpdate({
            target: [projectMemberships.projectId, projectMemberships.userId],
            set: { role: project.role, updatedAt: timestamp },
          });
      }
      await transaction
        .update(organizationInvitations)
        .set({ acceptedAt: timestamp, acceptedBy: userId })
        .where(eq(organizationInvitations.id, invitation.id));
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
      return invitation.organizationId;
    });
  }

  async listMembers(organizationId: string): Promise<MemberView[]> {
    const membershipRows = await this.database
      .select({ membership: organizationMemberships, user: users })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, organizationId));
    const projectRows = await this.database
      .select()
      .from(projectMemberships)
      .where(eq(projectMemberships.organizationId, organizationId));
    return membershipRows.map(({ membership, user }) => ({
      userId: user.id,
      email: user.email,
      name: user.name,
      organizationRole: membership.role as MemberView["organizationRole"],
      projectRoles: projectRows
        .filter((item) => item.userId === user.id)
        .map((item) => ({
          projectId: item.projectId,
          role: item.role as ProjectMembership["role"],
        })),
    }));
  }

  async upsertOrganizationMembership(
    membership: OrganizationMembership,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .insert(organizationMemberships)
        .values({
          ...membership,
          createdAt: new Date(membership.createdAt),
          updatedAt: new Date(membership.updatedAt),
        })
        .onConflictDoUpdate({
          target: [organizationMemberships.organizationId, organizationMemberships.userId],
          set: { role: membership.role, updatedAt: new Date(membership.updatedAt) },
        });
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async removeOrganizationMembership(
    organizationId: string,
    userId: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const memberships = await transaction
        .select({ userId: organizationMemberships.userId, role: organizationMemberships.role })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.organizationId, organizationId))
        .for("update");
      const target = memberships.find((membership) => membership.userId === userId);
      if (!target) throw new SecurityError("NOT_FOUND", "Organization member not found");
      if (
        target.role === "owner" &&
        memberships.filter((membership) => membership.role === "owner").length <= 1
      ) {
        throw new SecurityError("CONFLICT", "An organization must keep an owner");
      }
      const targetUser = await transaction
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (targetUser[0]) {
        await transaction
          .update(organizationInvitations)
          .set({ revokedAt: new Date(auditEvent.createdAt) })
          .where(
            and(
              eq(organizationInvitations.organizationId, organizationId),
              eq(organizationInvitations.email, targetUser[0].email),
              isNull(organizationInvitations.acceptedAt),
              isNull(organizationInvitations.revokedAt),
            ),
          );
      }
      await transaction
        .delete(projectMemberships)
        .where(
          and(
            eq(projectMemberships.organizationId, organizationId),
            eq(projectMemberships.userId, userId),
          ),
        );
      await transaction
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, userId),
          ),
        );
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async upsertProjectMembership(
    membership: ProjectMembership,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .insert(projectMemberships)
        .values({
          ...membership,
          createdAt: new Date(membership.createdAt),
          updatedAt: new Date(membership.updatedAt),
        })
        .onConflictDoUpdate({
          target: [projectMemberships.projectId, projectMemberships.userId],
          set: { role: membership.role, updatedAt: new Date(membership.updatedAt) },
        });
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async removeProjectMembership(
    organizationId: string,
    projectId: string,
    userId: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .delete(projectMemberships)
        .where(
          and(
            eq(projectMemberships.organizationId, organizationId),
            eq(projectMemberships.projectId, projectId),
            eq(projectMemberships.userId, userId),
          ),
        );
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async putSecret(secret: VaultSecret, auditEvent: SecurityAuditEvent): Promise<VaultSecret> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .insert(vaultSecrets)
        .values(toVaultSecretRow(secret))
        .onConflictDoUpdate({
          target: vaultSecrets.id,
          set: {
            name: secret.name,
            ciphertext: secret.ciphertext,
            iv: secret.iv,
            authTag: secret.authTag,
            keyVersion: secret.keyVersion,
            updatedAt: new Date(secret.updatedAt),
            deletedAt: null,
          },
        });
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
    return secret;
  }

  async getSecretById(
    organizationId: string,
    projectId: string,
    secretId: string,
  ): Promise<VaultSecret | null> {
    const rows = await this.database
      .select()
      .from(vaultSecrets)
      .where(
        and(
          eq(vaultSecrets.organizationId, organizationId),
          eq(vaultSecrets.projectId, projectId),
          eq(vaultSecrets.id, secretId),
        ),
      )
      .limit(1);
    return rows[0] ? fromVaultSecretRow(rows[0]) : null;
  }

  async listSecrets(organizationId: string, projectId: string): Promise<VaultSecret[]> {
    const rows = await this.database
      .select()
      .from(vaultSecrets)
      .where(
        and(
          eq(vaultSecrets.organizationId, organizationId),
          eq(vaultSecrets.projectId, projectId),
          sql`${vaultSecrets.deletedAt} is null`,
        ),
      )
      .orderBy(asc(vaultSecrets.name));
    return rows.map(fromVaultSecretRow);
  }

  async deleteSecret(
    organizationId: string,
    projectId: string,
    secretId: string,
    deletedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .update(vaultSecrets)
        .set({ deletedAt: new Date(deletedAt), updatedAt: new Date(deletedAt) })
        .where(
          and(
            eq(vaultSecrets.organizationId, organizationId),
            eq(vaultSecrets.projectId, projectId),
            eq(vaultSecrets.id, secretId),
          ),
        );
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
  }

  async listAuditEvents(
    organizationId: string,
    projectId: string | undefined,
    limit: number,
  ): Promise<SecurityAuditEvent[]> {
    const securityRows = await this.database
      .select()
      .from(securityAuditEvents)
      .where(
        and(
          eq(securityAuditEvents.organizationId, organizationId),
          projectId ? eq(securityAuditEvents.projectId, projectId) : undefined,
        ),
      )
      .orderBy(sql`${securityAuditEvents.createdAt} desc`)
      .limit(limit);
    const domainRows = await this.database
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, organizationId),
          projectId ? eq(auditEvents.projectId, projectId) : undefined,
        ),
      )
      .orderBy(sql`${auditEvents.createdAt} desc`)
      .limit(limit);
    return [
      ...securityRows.map(fromSecurityAuditRow),
      ...domainRows.map((row): SecurityAuditEvent => ({
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        actorId: row.actorId,
        action: row.action,
        outcome: "success",
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        ipAddress: typeof row.data.ipAddress === "string" ? row.data.ipAddress : null,
        userAgent: typeof row.data.userAgent === "string" ? row.data.userAgent : null,
        requestId: typeof row.data.requestId === "string" ? row.data.requestId : "system",
        data: row.data,
        createdAt: row.createdAt.toISOString(),
      })),
    ]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit);
  }

  async getRetentionPolicy(
    organizationId: string,
    projectId: string,
  ): Promise<RetentionPolicy | null> {
    const rows = await this.database
      .select()
      .from(retentionPolicies)
      .where(
        and(
          eq(retentionPolicies.organizationId, organizationId),
          eq(retentionPolicies.projectId, projectId),
        ),
      )
      .limit(1);
    return rows[0] ? { ...rows[0], updatedAt: rows[0].updatedAt.toISOString() } : null;
  }

  async putRetentionPolicy(
    policy: RetentionPolicy,
    auditEvent: SecurityAuditEvent,
  ): Promise<RetentionPolicy> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .insert(retentionPolicies)
        .values({ ...policy, updatedAt: new Date(policy.updatedAt) })
        .onConflictDoUpdate({
          target: [retentionPolicies.organizationId, retentionPolicies.projectId],
          set: {
            runDays: policy.runDays,
            artifactDays: policy.artifactDays,
            auditDays: policy.auditDays,
            updatedBy: policy.updatedBy,
            updatedAt: new Date(policy.updatedAt),
          },
        });
      await transaction.insert(securityAuditEvents).values(toSecurityAuditRow(auditEvent));
    });
    return policy;
  }

  async getOrganizationQuota(organizationId: string): Promise<OrganizationQuota | null> {
    const rows = await this.database
      .select()
      .from(organizationQuotas)
      .where(eq(organizationQuotas.organizationId, organizationId))
      .limit(1);
    return rows[0] ? { ...rows[0], updatedAt: rows[0].updatedAt.toISOString() } : null;
  }

  async listExpiredArtifacts(
    now: string,
    limit: number,
  ): Promise<Array<{ id: string; storageKey: string }>> {
    const rows = await this.database
      .select({ id: runArtifacts.id, storageKey: runArtifacts.storageKey })
      .from(runArtifacts)
      .innerJoin(
        retentionPolicies,
        and(
          eq(retentionPolicies.organizationId, runArtifacts.organizationId),
          eq(retentionPolicies.projectId, runArtifacts.projectId),
        ),
      )
      .where(
        sql`${runArtifacts.createdAt} < (${new Date(now)}::timestamptz - (${retentionPolicies.artifactDays} * interval '1 day'))`,
      )
      .limit(limit);
    return rows;
  }

  async deleteArtifactRecords(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.database.delete(runArtifacts).where(inArray(runArtifacts.id, ids));
  }

  async purgeExpiredRuns(now: string, limit: number): Promise<number> {
    const expired = await this.database
      .select({ id: runs.id })
      .from(runs)
      .innerJoin(
        retentionPolicies,
        and(
          eq(retentionPolicies.organizationId, runs.organizationId),
          eq(retentionPolicies.projectId, runs.projectId),
        ),
      )
      .where(
        and(
          inArray(runs.status, ["succeeded", "failed", "cancelled"]),
          sql`${runs.finishedAt} < (${new Date(now)}::timestamptz - (${retentionPolicies.runDays} * interval '1 day'))`,
        ),
      )
      .limit(limit);
    const ids = expired.map((item) => item.id);
    if (ids.length === 0) return 0;
    await this.database.transaction(async (transaction) => {
      await transaction.delete(runArtifacts).where(inArray(runArtifacts.runId, ids));
      await transaction.delete(runStepResults).where(inArray(runStepResults.runId, ids));
      await transaction.delete(runAttempts).where(inArray(runAttempts.runId, ids));
      await transaction.delete(runSnapshots).where(inArray(runSnapshots.runId, ids));
      await transaction.delete(outboxEvents).where(inArray(outboxEvents.runId, ids));
      await transaction.delete(runs).where(inArray(runs.id, ids));
    });
    return ids.length;
  }

  async purgeExpiredAuditEvents(now: string, limit: number): Promise<number> {
    const securityRows = await this.database
      .select({ id: securityAuditEvents.id })
      .from(securityAuditEvents)
      .innerJoin(
        retentionPolicies,
        and(
          eq(retentionPolicies.organizationId, securityAuditEvents.organizationId),
          eq(retentionPolicies.projectId, securityAuditEvents.projectId),
        ),
      )
      .where(
        sql`${securityAuditEvents.createdAt} < (${new Date(now)}::timestamptz - (${retentionPolicies.auditDays} * interval '1 day'))`,
      )
      .limit(limit);
    const domainRows = await this.database
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .innerJoin(
        retentionPolicies,
        and(
          eq(retentionPolicies.organizationId, auditEvents.organizationId),
          eq(retentionPolicies.projectId, auditEvents.projectId),
        ),
      )
      .where(
        sql`${auditEvents.createdAt} < (${new Date(now)}::timestamptz - (${retentionPolicies.auditDays} * interval '1 day'))`,
      )
      .limit(limit);
    const securityIds = securityRows.map((item) => item.id);
    const domainIds = domainRows.map((item) => item.id);
    await this.database.transaction(async (transaction) => {
      if (securityIds.length) {
        await transaction
          .delete(securityAuditEvents)
          .where(inArray(securityAuditEvents.id, securityIds));
      }
      if (domainIds.length) {
        await transaction.delete(auditEvents).where(inArray(auditEvents.id, domainIds));
      }
    });
    return securityIds.length + domainIds.length;
  }

  async createOrganization(record: CreateOrganizationRecord): Promise<Organization> {
    try {
      await this.database.transaction(async (transaction) => {
        await transaction.insert(organizations).values(toOrganizationRow(record.organization));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return record.organization;
    } catch (error) {
      throw mapDatabaseError(error, "Organization slug already exists");
    }
  }

  async listOrganizations(options: {
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Organization[]> {
    const cursorCondition = options.cursor
      ? or(
          gt(organizations.createdAt, new Date(options.cursor.createdAt)),
          and(
            eq(organizations.createdAt, new Date(options.cursor.createdAt)),
            gt(organizations.id, options.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(organizations)
      .where(cursorCondition)
      .orderBy(asc(organizations.createdAt), asc(organizations.id))
      .limit(options.limit);
    return rows.map(fromOrganizationRow);
  }

  async createProject(record: CreateProjectRecord): Promise<Project> {
    try {
      await this.database.transaction(async (transaction) => {
        const parent = await transaction
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, record.project.organizationId))
          .limit(1);
        if (!parent[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Organization not found");

        await transaction.insert(projects).values(toProjectRow(record.project));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return record.project;
    } catch (error) {
      throw mapDatabaseError(error, "Project slug already exists in this organization");
    }
  }

  async listProjects(scope: {
    organizationId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Project[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(projects.createdAt, new Date(scope.cursor.createdAt)),
          and(
            eq(projects.createdAt, new Date(scope.cursor.createdAt)),
            gt(projects.id, scope.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(projects)
      .where(and(eq(projects.organizationId, scope.organizationId), cursorCondition))
      .orderBy(asc(projects.createdAt), asc(projects.id))
      .limit(scope.limit);
    return rows.map(fromProjectRow);
  }

  async registerApplication(record: RegisterApplicationRecord): Promise<ApplicationRegistration> {
    try {
      await this.database.transaction(async (transaction) => {
        const parent = await transaction
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.id, record.application.projectId),
              eq(projects.organizationId, record.application.organizationId),
            ),
          )
          .limit(1);
        if (!parent[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Project not found");

        await transaction.insert(applications).values(toApplicationRow(record.application));
        await transaction.insert(applicationVersions).values(toVersionRow(record.version));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return { application: record.application, version: record.version };
    } catch (error) {
      throw mapDatabaseError(error, "Application slug already exists in this project");
    }
  }

  async createEnvironment(record: CreateEnvironmentRecord): Promise<Environment> {
    try {
      await this.database.transaction(async (transaction) => {
        const parent = await transaction
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(
              eq(applications.id, record.environment.applicationId),
              eq(applications.projectId, record.environment.projectId),
              eq(applications.organizationId, record.environment.organizationId),
            ),
          )
          .limit(1);
        if (!parent[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");

        await transaction.insert(environments).values(toEnvironmentRow(record.environment));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return record.environment;
    } catch (error) {
      throw mapDatabaseError(error, "Environment name already exists for this application");
    }
  }

  async listEnvironments(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Environment[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(environments.createdAt, new Date(scope.cursor.createdAt)),
          and(
            eq(environments.createdAt, new Date(scope.cursor.createdAt)),
            gt(environments.id, scope.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(environments)
      .where(
        and(
          eq(environments.organizationId, scope.organizationId),
          eq(environments.projectId, scope.projectId),
          eq(environments.applicationId, scope.applicationId),
          cursorCondition,
        ),
      )
      .orderBy(asc(environments.createdAt), asc(environments.id))
      .limit(scope.limit);
    return rows.map(fromEnvironmentRow);
  }

  async getApplication(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
  }): Promise<ApplicationRegistration | null> {
    const rows = await this.database
      .select({ application: applications, version: applicationVersions })
      .from(applications)
      .innerJoin(
        applicationVersions,
        and(
          eq(applicationVersions.applicationId, applications.id),
          eq(applicationVersions.version, applications.currentVersion),
        ),
      )
      .where(
        and(
          eq(applications.organizationId, scope.organizationId),
          eq(applications.projectId, scope.projectId),
          eq(applications.id, scope.applicationId),
        ),
      )
      .limit(1);

    return rows[0]
      ? {
          application: fromApplicationRow(rows[0].application),
          version: fromVersionRow(rows[0].version),
        }
      : null;
  }

  async getApplicationVersion(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    version: number;
  }): Promise<ApplicationVersion | null> {
    const rows = await this.database
      .select()
      .from(applicationVersions)
      .where(
        and(
          eq(applicationVersions.organizationId, scope.organizationId),
          eq(applicationVersions.projectId, scope.projectId),
          eq(applicationVersions.applicationId, scope.applicationId),
          eq(applicationVersions.version, scope.version),
        ),
      )
      .limit(1);
    return rows[0] ? fromVersionRow(rows[0]) : null;
  }

  async getEnvironment(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    environmentId: string;
  }): Promise<Environment | null> {
    const rows = await this.database
      .select()
      .from(environments)
      .where(
        and(
          eq(environments.organizationId, scope.organizationId),
          eq(environments.projectId, scope.projectId),
          eq(environments.applicationId, scope.applicationId),
          eq(environments.id, scope.environmentId),
        ),
      )
      .limit(1);
    return rows[0] ? fromEnvironmentRow(rows[0]) : null;
  }

  async listApplications(scope: {
    organizationId: string;
    projectId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<ApplicationRegistration[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(applications.createdAt, new Date(scope.cursor.createdAt)),
          and(
            eq(applications.createdAt, new Date(scope.cursor.createdAt)),
            gt(applications.id, scope.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select({ application: applications, version: applicationVersions })
      .from(applications)
      .innerJoin(
        applicationVersions,
        and(
          eq(applicationVersions.applicationId, applications.id),
          eq(applicationVersions.version, applications.currentVersion),
        ),
      )
      .where(
        and(
          eq(applications.organizationId, scope.organizationId),
          eq(applications.projectId, scope.projectId),
          sql`${applications.archivedAt} is null`,
          cursorCondition,
        ),
      )
      .orderBy(asc(applications.createdAt), asc(applications.id))
      .limit(scope.limit);

    return rows.map((row) => ({
      application: fromApplicationRow(row.application),
      version: fromVersionRow(row.version),
    }));
  }

  async createWorkflow(record: CreateWorkflowRecord): Promise<Workflow> {
    try {
      await this.database.transaction(async (transaction) => {
        const parent = await transaction
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(
              eq(applications.id, record.workflow.applicationId),
              eq(applications.projectId, record.workflow.projectId),
              eq(applications.organizationId, record.workflow.organizationId),
            ),
          )
          .limit(1);
        if (!parent[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");

        await transaction.insert(workflows).values(toWorkflowRow(record.workflow));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return record.workflow;
    } catch (error) {
      throw mapDatabaseError(error, "Workflow slug already exists for this application");
    }
  }

  async updateWorkflowDraft(record: UpdateWorkflowDraftRecord): Promise<Workflow> {
    return this.database.transaction(async (transaction) => {
      const updated = await transaction
        .update(workflows)
        .set({
          ...(record.name ? { name: record.name } : {}),
          draftDefinition: record.definition,
          draftRevision: sql`${workflows.draftRevision} + 1`,
          updatedAt: new Date(record.updatedAt),
        })
        .where(
          and(
            workflowScopeCondition(record),
            eq(workflows.draftRevision, record.expectedRevision),
            sql`${workflows.archivedAt} is null`,
          ),
        )
        .returning();

      if (!updated[0]) {
        const current = await transaction
          .select({ revision: workflows.draftRevision })
          .from(workflows)
          .where(workflowScopeCondition(record))
          .limit(1);
        if (!current[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");
        throw revisionConflict(current[0].revision);
      }
      await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      return fromWorkflowRow(updated[0]);
    });
  }

  async publishWorkflow(record: PublishWorkflowRecord): Promise<WorkflowPublication> {
    return this.database.transaction(async (transaction) => {
      const selected = await transaction
        .select()
        .from(workflows)
        .where(and(workflowScopeCondition(record), sql`${workflows.archivedAt} is null`))
        .limit(1)
        .for("update");
      if (!selected[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");

      const workflow = fromWorkflowRow(selected[0]);
      if (workflow.draftRevision !== record.expectedRevision) {
        throw revisionConflict(workflow.draftRevision);
      }
      if (workflow.currentVersion) {
        const current = await transaction
          .select({
            version: workflowVersions.version,
            sourceRevision: workflowVersions.sourceRevision,
          })
          .from(workflowVersions)
          .where(
            and(
              eq(workflowVersions.workflowId, workflow.id),
              eq(workflowVersions.version, workflow.currentVersion),
            ),
          )
          .limit(1);
        if (current[0]?.sourceRevision === record.expectedRevision) {
          throw new DomainError("CONFLICT", "This workflow draft is already published", {
            currentVersion: current[0].version,
            sourceRevision: current[0].sourceRevision,
          });
        }
      }

      const versionNumber = (workflow.currentVersion ?? 0) + 1;
      const applicationRows = await transaction
        .select({ currentVersion: applications.currentVersion })
        .from(applications)
        .where(eq(applications.id, workflow.applicationId))
        .limit(1);
      if (!applicationRows[0]) {
        throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");
      }
      const version: WorkflowVersion = {
        id: record.versionId,
        organizationId: workflow.organizationId,
        projectId: workflow.projectId,
        applicationId: workflow.applicationId,
        workflowId: workflow.id,
        applicationVersion: applicationRows[0].currentVersion,
        version: versionNumber,
        sourceRevision: workflow.draftRevision,
        definition: workflow.draftDefinition,
        publishedBy: record.publishedBy,
        createdAt: record.createdAt,
      };
      await transaction.insert(workflowVersions).values(toWorkflowVersionRow(version));
      const updated = await transaction
        .update(workflows)
        .set({ currentVersion: versionNumber, updatedAt: new Date(record.createdAt) })
        .where(eq(workflows.id, workflow.id))
        .returning();
      await transaction.insert(auditEvents).values(
        toAuditRow({
          ...record.auditEvent,
          data: { ...record.auditEvent.data, version: versionNumber },
        }),
      );
      return { workflow: fromWorkflowRow(updated[0]!), version };
    });
  }

  async getWorkflow(scope: WorkflowIdentity): Promise<Workflow | null> {
    const rows = await this.database
      .select()
      .from(workflows)
      .where(workflowScopeCondition(scope))
      .limit(1);
    return rows[0] ? fromWorkflowRow(rows[0]) : null;
  }

  async getWorkflowVersion(
    scope: WorkflowIdentity & { version: number },
  ): Promise<WorkflowPublication | null> {
    const rows = await this.database
      .select({ workflow: workflows, version: workflowVersions })
      .from(workflows)
      .innerJoin(
        workflowVersions,
        and(
          eq(workflowVersions.workflowId, workflows.id),
          eq(workflowVersions.version, scope.version),
        ),
      )
      .where(workflowScopeCondition(scope))
      .limit(1);
    return rows[0]
      ? {
          workflow: fromWorkflowRow(rows[0].workflow),
          version: fromWorkflowVersionRow(rows[0].version),
        }
      : null;
  }

  async listWorkflows(
    scope: WorkflowScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Workflow[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(workflows.createdAt, new Date(scope.cursor.createdAt)),
          and(
            eq(workflows.createdAt, new Date(scope.cursor.createdAt)),
            gt(workflows.id, scope.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(workflows)
      .where(
        and(
          eq(workflows.organizationId, scope.organizationId),
          eq(workflows.projectId, scope.projectId),
          eq(workflows.applicationId, scope.applicationId),
          sql`${workflows.archivedAt} is null`,
          cursorCondition,
        ),
      )
      .orderBy(asc(workflows.createdAt), asc(workflows.id))
      .limit(scope.limit);
    return rows.map(fromWorkflowRow);
  }

  async createDataset(record: CreateDatasetRecord): Promise<Dataset> {
    try {
      await this.database.transaction(async (transaction) => {
        const parent = await transaction
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.id, record.dataset.projectId),
              eq(projects.organizationId, record.dataset.organizationId),
            ),
          )
          .limit(1);
        if (!parent[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Project not found");
        await transaction.insert(datasets).values(toDatasetRow(record.dataset));
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      });
      return record.dataset;
    } catch (error) {
      throw mapDatabaseError(error, "Dataset slug already exists in this project");
    }
  }

  async updateDatasetDraft(record: UpdateDatasetDraftRecord): Promise<Dataset> {
    return this.database.transaction(async (transaction) => {
      const updated = await transaction
        .update(datasets)
        .set({
          ...(record.name ? { name: record.name } : {}),
          draftDefinition: record.definition,
          draftRevision: sql`${datasets.draftRevision} + 1`,
          updatedAt: new Date(record.updatedAt),
        })
        .where(
          and(
            datasetScopeCondition(record),
            eq(datasets.draftRevision, record.expectedRevision),
            sql`${datasets.archivedAt} is null`,
          ),
        )
        .returning();
      if (!updated[0]) {
        const current = await transaction
          .select({ revision: datasets.draftRevision })
          .from(datasets)
          .where(datasetScopeCondition(record))
          .limit(1);
        if (!current[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
        throw datasetRevisionConflict(current[0].revision);
      }
      await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
      return fromDatasetRow(updated[0]);
    });
  }

  async publishDataset(record: PublishDatasetRecord): Promise<DatasetPublication> {
    return this.database.transaction(async (transaction) => {
      const selected = await transaction
        .select()
        .from(datasets)
        .where(and(datasetScopeCondition(record), sql`${datasets.archivedAt} is null`))
        .limit(1)
        .for("update");
      if (!selected[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
      const dataset = fromDatasetRow(selected[0]);
      if (dataset.draftRevision !== record.expectedRevision) {
        throw datasetRevisionConflict(dataset.draftRevision);
      }
      if (dataset.currentVersion) {
        const current = await transaction
          .select({
            version: datasetVersions.version,
            sourceRevision: datasetVersions.sourceRevision,
          })
          .from(datasetVersions)
          .where(
            and(
              eq(datasetVersions.datasetId, dataset.id),
              eq(datasetVersions.version, dataset.currentVersion),
            ),
          )
          .limit(1);
        if (current[0]?.sourceRevision === record.expectedRevision) {
          throw new DomainError("CONFLICT", "This dataset draft is already published", {
            currentVersion: current[0].version,
            sourceRevision: current[0].sourceRevision,
          });
        }
      }
      const versionNumber = (dataset.currentVersion ?? 0) + 1;
      const version: DatasetVersion = {
        id: record.versionId,
        organizationId: dataset.organizationId,
        projectId: dataset.projectId,
        datasetId: dataset.id,
        version: versionNumber,
        sourceRevision: dataset.draftRevision,
        definition: dataset.draftDefinition,
        contentHash: record.contentHash,
        rowCount: record.rowCount,
        byteSize: record.byteSize,
        publishedBy: record.publishedBy,
        createdAt: record.createdAt,
      };
      await transaction.insert(datasetVersions).values(toDatasetVersionRow(version));
      const updated = await transaction
        .update(datasets)
        .set({ currentVersion: versionNumber, updatedAt: new Date(record.createdAt) })
        .where(eq(datasets.id, dataset.id))
        .returning();
      await transaction.insert(auditEvents).values(
        toAuditRow({
          ...record.auditEvent,
          data: {
            ...record.auditEvent.data,
            version: versionNumber,
            contentHash: record.contentHash,
          },
        }),
      );
      return { dataset: fromDatasetRow(updated[0]!), version };
    });
  }

  async getDataset(scope: DatasetIdentity): Promise<Dataset | null> {
    const rows = await this.database
      .select()
      .from(datasets)
      .where(datasetScopeCondition(scope))
      .limit(1);
    return rows[0] ? fromDatasetRow(rows[0]) : null;
  }

  async getDatasetVersion(
    scope: DatasetIdentity & { version: number },
  ): Promise<DatasetPublication | null> {
    const rows = await this.database
      .select({ dataset: datasets, version: datasetVersions })
      .from(datasets)
      .innerJoin(
        datasetVersions,
        and(eq(datasetVersions.datasetId, datasets.id), eq(datasetVersions.version, scope.version)),
      )
      .where(datasetScopeCondition(scope))
      .limit(1);
    return rows[0]
      ? {
          dataset: fromDatasetRow(rows[0].dataset),
          version: fromDatasetVersionRow(rows[0].version),
        }
      : null;
  }

  async listDatasets(
    scope: DatasetScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Dataset[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(datasets.createdAt, new Date(scope.cursor.createdAt)),
          and(
            eq(datasets.createdAt, new Date(scope.cursor.createdAt)),
            gt(datasets.id, scope.cursor.id),
          ),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(datasets)
      .where(
        and(
          eq(datasets.organizationId, scope.organizationId),
          eq(datasets.projectId, scope.projectId),
          sql`${datasets.archivedAt} is null`,
          cursorCondition,
        ),
      )
      .orderBy(asc(datasets.createdAt), asc(datasets.id))
      .limit(scope.limit);
    return rows.map(fromDatasetRow);
  }

  async createRun(record: CreateRunRecord): Promise<RunCreation> {
    try {
      return await this.database.transaction(async (transaction) => {
        const inserted = await transaction
          .insert(runs)
          .values(toRunRow(record.run))
          .onConflictDoNothing({ target: [runs.projectId, runs.idempotencyKey] })
          .returning();
        if (!inserted[0]) {
          const existing = await transaction
            .select()
            .from(runs)
            .where(
              and(
                eq(runs.projectId, record.run.projectId),
                eq(runs.idempotencyKey, record.run.idempotencyKey),
              ),
            )
            .limit(1);
          if (!existing[0]) throw new Error("Idempotent run disappeared");
          const run = fromRunRow(existing[0]);
          if (run.requestHash !== record.run.requestHash) {
            throw new DomainError(
              "CONFLICT",
              "Idempotency key was already used for another request",
            );
          }
          const snapshots = await transaction
            .select()
            .from(runSnapshots)
            .where(eq(runSnapshots.runId, run.id))
            .limit(1);
          if (!snapshots[0]) throw new Error("Run snapshot is missing");
          return { run, snapshot: fromRunSnapshotRow(snapshots[0]), created: false };
        }
        await transaction.insert(runSnapshots).values(toRunSnapshotRow(record.snapshot));
        await transaction.insert(outboxEvents).values({
          id: record.outboxId,
          organizationId: record.run.organizationId,
          projectId: record.run.projectId,
          runId: record.run.id,
          eventType: "run.dispatch.requested",
          status: "pending",
          attempts: 0,
          availableAt: new Date(record.run.createdAt),
          createdAt: new Date(record.run.createdAt),
        });
        await transaction.insert(auditEvents).values(toAuditRow(record.auditEvent));
        return { run: record.run, snapshot: record.snapshot, created: true };
      });
    } catch (error) {
      throw mapDatabaseError(error, "Run idempotency key already exists");
    }
  }

  async saveRunConfiguration(configuration: RunConfiguration): Promise<RunConfiguration> {
    const rows = await this.database
      .insert(runConfigurations)
      .values({
        ...configuration,
        createdAt: new Date(configuration.createdAt),
        updatedAt: new Date(configuration.updatedAt),
      })
      .onConflictDoUpdate({
        target: [runConfigurations.applicationId, runConfigurations.name],
        set: {
          environmentId: configuration.environmentId,
          workflowId: configuration.workflowId,
          datasetId: configuration.datasetId,
          browser: configuration.browser,
          authState: configuration.authState,
          createdBy: configuration.createdBy,
          updatedAt: new Date(configuration.updatedAt),
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("Run configuration was not saved");
    return {
      ...row,
      browser: row.browser as RunConfiguration["browser"],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listRunConfigurations(
    scope: RunScope & { applicationId: string },
  ): Promise<RunConfiguration[]> {
    const rows = await this.database
      .select()
      .from(runConfigurations)
      .where(
        and(
          eq(runConfigurations.organizationId, scope.organizationId),
          eq(runConfigurations.projectId, scope.projectId),
          eq(runConfigurations.applicationId, scope.applicationId),
        ),
      )
      .orderBy(asc(runConfigurations.name));
    return rows.map((row) => ({
      ...row,
      browser: row.browser as RunConfiguration["browser"],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async getRun(scope: RunScope & { runId: string }): Promise<RunCreation | null> {
    const rows = await this.database
      .select({ run: runs, snapshot: runSnapshots })
      .from(runs)
      .innerJoin(runSnapshots, eq(runSnapshots.runId, runs.id))
      .where(
        and(
          eq(runs.id, scope.runId),
          eq(runs.organizationId, scope.organizationId),
          eq(runs.projectId, scope.projectId),
        ),
      )
      .limit(1);
    return rows[0]
      ? {
          run: fromRunRow(rows[0].run),
          snapshot: fromRunSnapshotRow(rows[0].snapshot),
          created: false,
        }
      : null;
  }

  async listRuns(
    scope: RunScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Run[]> {
    const cursorCondition = scope.cursor
      ? or(
          gt(runs.createdAt, new Date(scope.cursor.createdAt)),
          and(eq(runs.createdAt, new Date(scope.cursor.createdAt)), gt(runs.id, scope.cursor.id)),
        )
      : undefined;
    const rows = await this.database
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.organizationId, scope.organizationId),
          eq(runs.projectId, scope.projectId),
          cursorCondition,
        ),
      )
      .orderBy(asc(runs.createdAt), asc(runs.id))
      .limit(scope.limit);
    return rows.map(fromRunRow);
  }

  async listPendingRunDispatches(limit: number): Promise<RunDispatch[]> {
    const rows = await this.database
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.eventType, "run.dispatch.requested"),
          eq(outboxEvents.status, "pending"),
          lte(outboxEvents.availableAt, new Date()),
        ),
      )
      .orderBy(asc(outboxEvents.createdAt))
      .limit(limit);
    return rows.map((row) => ({
      outboxId: row.id,
      runId: row.runId,
      organizationId: row.organizationId,
      projectId: row.projectId,
      attempt: row.attempts + 1,
    }));
  }

  async markRunDispatched(input: {
    outboxId: string;
    runId: string;
    queueJobId: string;
    dispatchedAt: string;
  }): Promise<void> {
    const timestamp = new Date(input.dispatchedAt);
    await this.database.transaction(async (transaction) => {
      await transaction
        .update(outboxEvents)
        .set({
          status: "processed",
          attempts: sql`${outboxEvents.attempts} + 1`,
          lastAttemptAt: timestamp,
          processedAt: timestamp,
          lastError: null,
        })
        .where(eq(outboxEvents.id, input.outboxId));
      await transaction
        .update(runs)
        .set({
          queueJobId: input.queueJobId,
          status: sql`case when ${runs.status} = 'pending' then 'queued' else ${runs.status} end`,
          queuedAt: sql`case when ${runs.status} = 'pending' then ${timestamp} else ${runs.queuedAt} end`,
        })
        .where(eq(runs.id, input.runId));
    });
  }

  async markRunDispatchFailed(input: {
    outboxId: string;
    error: string;
    attemptedAt: string;
  }): Promise<void> {
    const attemptedAt = new Date(input.attemptedAt);
    await this.database
      .update(outboxEvents)
      .set({
        attempts: sql`${outboxEvents.attempts} + 1`,
        lastAttemptAt: attemptedAt,
        lastError: input.error,
        availableAt: new Date(attemptedAt.getTime() + 5_000),
      })
      .where(eq(outboxEvents.id, input.outboxId));
  }

  async markRunAccepted(input: {
    runId: string;
    workerId: string;
    acceptedAt: string;
  }): Promise<Run | null> {
    const updated = await this.database
      .update(runs)
      .set({
        status: "accepted",
        workerId: input.workerId,
        acceptedAt: new Date(input.acceptedAt),
      })
      .where(and(eq(runs.id, input.runId), inArray(runs.status, ["pending", "queued"])))
      .returning();
    if (updated[0]) return fromRunRow(updated[0]);
    const existing = await this.database
      .select()
      .from(runs)
      .where(eq(runs.id, input.runId))
      .limit(1);
    return existing[0] ? fromRunRow(existing[0]) : null;
  }

  async claimRunExecution(input: {
    organizationId: string;
    projectId: string;
    runId: string;
    workerId: string;
    startedAt: string;
    attempts: RunAttempt[];
  }): Promise<RunCreation | null> {
    return this.database.transaction(async (transaction) => {
      const startedAt = new Date(input.startedAt);
      const claimed = await transaction
        .update(runs)
        .set({ status: "running", workerId: input.workerId, startedAt })
        .where(
          and(
            eq(runs.id, input.runId),
            eq(runs.organizationId, input.organizationId),
            eq(runs.projectId, input.projectId),
            eq(runs.status, "accepted"),
          ),
        )
        .returning();
      if (!claimed[0]) return null;
      await transaction.insert(runAttempts).values(input.attempts.map(toRunAttemptRow));
      const snapshots = await transaction
        .select()
        .from(runSnapshots)
        .where(eq(runSnapshots.runId, input.runId))
        .limit(1);
      if (!snapshots[0]) throw new Error("Run snapshot is missing");
      return {
        run: fromRunRow(claimed[0]),
        snapshot: fromRunSnapshotRow(snapshots[0]),
        created: false,
      };
    });
  }

  async completeRunAttempt(input: {
    attempt: RunAttempt;
    steps: RunStepResult[];
    artifacts: RunArtifact[];
  }): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const updated = await transaction
        .update(runAttempts)
        .set({
          status: input.attempt.status,
          outputs: input.attempt.outputs,
          errorCode: input.attempt.errorCode,
          errorMessage: input.attempt.errorMessage,
          finishedAt: input.attempt.finishedAt ? new Date(input.attempt.finishedAt) : null,
        })
        .where(
          and(
            eq(runAttempts.id, input.attempt.id),
            eq(runAttempts.runId, input.attempt.runId),
            eq(runAttempts.status, "running"),
          ),
        )
        .returning({ id: runAttempts.id });
      if (!updated[0]) throw new DomainError("RESOURCE_NOT_FOUND", "Run attempt not found");
      if (input.steps.length > 0) {
        await transaction.insert(runStepResults).values(input.steps.map(toRunStepResultRow));
      }
      if (input.artifacts.length > 0) {
        await transaction.insert(runArtifacts).values(input.artifacts.map(toRunArtifactRow));
      }
    });
  }

  async completeRun(input: {
    runId: string;
    status: "succeeded" | "failed";
    finishedAt: string;
  }): Promise<Run | null> {
    const updated = await this.database
      .update(runs)
      .set({ status: input.status, finishedAt: new Date(input.finishedAt) })
      .where(and(eq(runs.id, input.runId), eq(runs.status, "running")))
      .returning();
    if (updated[0]) return fromRunRow(updated[0]);
    const existing = await this.database
      .select()
      .from(runs)
      .where(eq(runs.id, input.runId))
      .limit(1);
    return existing[0] ? fromRunRow(existing[0]) : null;
  }

  async getRunExecution(scope: RunScope & { runId: string }): Promise<RunExecutionDetails | null> {
    const runRows = await this.database
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, scope.runId),
          eq(runs.organizationId, scope.organizationId),
          eq(runs.projectId, scope.projectId),
        ),
      )
      .limit(1);
    if (!runRows[0]) return null;
    const attemptRows = await this.database
      .select()
      .from(runAttempts)
      .where(eq(runAttempts.runId, scope.runId))
      .orderBy(asc(runAttempts.caseIndex), asc(runAttempts.attemptNumber));
    const attemptIds = attemptRows.map((attempt) => attempt.id);
    const [stepRows, artifactRows] =
      attemptIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.database
              .select()
              .from(runStepResults)
              .where(inArray(runStepResults.attemptId, attemptIds))
              .orderBy(asc(runStepResults.stepIndex)),
            this.database
              .select()
              .from(runArtifacts)
              .where(inArray(runArtifacts.attemptId, attemptIds))
              .orderBy(asc(runArtifacts.createdAt)),
          ]);
    return {
      runId: scope.runId,
      status: fromRunRow(runRows[0]).status,
      attempts: attemptRows.map((attemptRow) => ({
        ...fromRunAttemptRow(attemptRow),
        steps: stepRows
          .filter((step) => step.attemptId === attemptRow.id)
          .map(fromRunStepResultRow),
        artifacts: artifactRows
          .filter((artifact) => artifact.attemptId === attemptRow.id)
          .map(fromRunArtifactRow),
      })),
    };
  }

  async isReady(): Promise<boolean> {
    try {
      await this.database.execute(sql`select 1`);
      return true;
    } catch {
      return false;
    }
  }

  async save(state: PersistedRecorderState): Promise<void> {
    const session = state.session;
    await this.database
      .insert(recorderSessionStates)
      .values({
        id: session.id,
        organizationId: session.organizationId,
        projectId: session.projectId,
        applicationId: session.applicationId,
        status: session.status,
        stepRevision: session.stepRevision,
        snapshot: state,
        expiresAt: new Date(session.expiresAt),
        updatedAt: new Date(state.persistedAt),
      })
      .onConflictDoUpdate({
        target: recorderSessionStates.id,
        set: {
          status: session.status,
          stepRevision: session.stepRevision,
          snapshot: state,
          expiresAt: new Date(session.expiresAt),
          updatedAt: new Date(state.persistedAt),
        },
      });
  }

  async loadUnexpired(now: Date): Promise<PersistedRecorderState[]> {
    const rows = await this.database
      .select({ snapshot: recorderSessionStates.snapshot })
      .from(recorderSessionStates)
      .where(gt(recorderSessionStates.expiresAt, now))
      .orderBy(asc(recorderSessionStates.updatedAt));
    return rows.map((row) => persistedRecorderStateSchema.parse(row.snapshot));
  }

  async deleteExpired(now: Date): Promise<number> {
    const deleted = await this.database
      .delete(recorderSessionStates)
      .where(lte(recorderSessionStates.expiresAt, now))
      .returning({ id: recorderSessionStates.id });
    return deleted.length;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function toOrganizationRow(value: Organization) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toUserRow(value: User) {
  return {
    ...value,
    emailVerifiedAt: value.emailVerifiedAt ? new Date(value.emailVerifiedAt) : null,
    createdAt: new Date(value.createdAt),
    updatedAt: new Date(value.updatedAt),
  };
}

function fromUserRow(value: typeof users.$inferSelect): User {
  return {
    ...value,
    status: value.status as User["status"],
    emailVerifiedAt: value.emailVerifiedAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
  };
}

function toSessionRow(value: Session) {
  return {
    ...value,
    expiresAt: new Date(value.expiresAt),
    lastSeenAt: new Date(value.lastSeenAt),
    revokedAt: value.revokedAt ? new Date(value.revokedAt) : null,
    createdAt: new Date(value.createdAt),
  };
}

function fromSessionRow(value: typeof userSessions.$inferSelect): Session {
  return {
    ...value,
    expiresAt: value.expiresAt.toISOString(),
    lastSeenAt: value.lastSeenAt.toISOString(),
    revokedAt: value.revokedAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
  };
}

function toInvitationRow(value: OrganizationInvitation) {
  return {
    ...value,
    expiresAt: new Date(value.expiresAt),
    acceptedAt: value.acceptedAt ? new Date(value.acceptedAt) : null,
    revokedAt: value.revokedAt ? new Date(value.revokedAt) : null,
    createdAt: new Date(value.createdAt),
  };
}

function fromInvitationRow(
  value: typeof organizationInvitations.$inferSelect,
): OrganizationInvitation {
  return {
    ...value,
    organizationRole: value.organizationRole as OrganizationInvitation["organizationRole"],
    expiresAt: value.expiresAt.toISOString(),
    acceptedAt: value.acceptedAt?.toISOString() ?? null,
    revokedAt: value.revokedAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
  };
}

function invitationStatus(invitation: OrganizationInvitation): InvitationPreview["status"] {
  if (invitation.revokedAt) return "revoked";
  if (invitation.acceptedAt) return "accepted";
  if (Date.parse(invitation.expiresAt) <= Date.now()) return "expired";
  return "pending";
}

function assertPersistedInvitation(
  invitation: OrganizationInvitation | null,
  email: string,
): asserts invitation is OrganizationInvitation {
  if (!invitation) throw new SecurityError("NOT_FOUND", "Invitation not found");
  if (invitation.revokedAt) throw new SecurityError("CONFLICT", "Invitation has been revoked");
  if (invitation.acceptedAt) throw new SecurityError("CONFLICT", "Invitation was already used");
  if (Date.parse(invitation.expiresAt) <= Date.now()) {
    throw new SecurityError("CONFLICT", "Invitation has expired");
  }
  if (invitation.email !== email.trim().toLowerCase()) {
    throw new SecurityError("ACCESS_DENIED", "Invitation belongs to another email address");
  }
}

function toSecurityAuditRow(value: SecurityAuditEvent) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function fromSecurityAuditRow(value: typeof securityAuditEvents.$inferSelect): SecurityAuditEvent {
  return {
    ...value,
    outcome: value.outcome as SecurityAuditEvent["outcome"],
    createdAt: value.createdAt.toISOString(),
  };
}

function toVaultSecretRow(value: VaultSecret) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    updatedAt: new Date(value.updatedAt),
    deletedAt: value.deletedAt ? new Date(value.deletedAt) : null,
  };
}

function fromVaultSecretRow(value: typeof vaultSecrets.$inferSelect): VaultSecret {
  return {
    ...value,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
    deletedAt: value.deletedAt?.toISOString() ?? null,
  };
}

function toProjectRow(value: Project) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toApplicationRow(value: Application) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    archivedAt: value.archivedAt ? new Date(value.archivedAt) : null,
  };
}

function toVersionRow(value: ApplicationVersion) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toEnvironmentRow(value: Environment) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    updatedAt: new Date(value.updatedAt),
  };
}

function toWorkflowRow(value: Workflow) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    updatedAt: new Date(value.updatedAt),
    archivedAt: value.archivedAt ? new Date(value.archivedAt) : null,
  };
}

function toWorkflowVersionRow(value: WorkflowVersion) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toDatasetRow(value: Dataset) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    updatedAt: new Date(value.updatedAt),
    archivedAt: value.archivedAt ? new Date(value.archivedAt) : null,
  };
}

function toDatasetVersionRow(value: DatasetVersion) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toRunRow(value: Run) {
  return {
    ...value,
    createdAt: new Date(value.createdAt),
    queuedAt: value.queuedAt ? new Date(value.queuedAt) : null,
    acceptedAt: value.acceptedAt ? new Date(value.acceptedAt) : null,
    startedAt: value.startedAt ? new Date(value.startedAt) : null,
    finishedAt: value.finishedAt ? new Date(value.finishedAt) : null,
  };
}

function toRunSnapshotRow(value: RunSnapshot) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toRunAttemptRow(value: RunAttempt) {
  return {
    ...value,
    startedAt: new Date(value.startedAt),
    finishedAt: value.finishedAt ? new Date(value.finishedAt) : null,
  };
}

function toRunStepResultRow(value: RunStepResult) {
  return {
    ...value,
    startedAt: new Date(value.startedAt),
    finishedAt: new Date(value.finishedAt),
  };
}

function toRunArtifactRow(value: RunArtifact) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function toAuditRow(value: RegisterApplicationRecord["auditEvent"]) {
  return { ...value, createdAt: new Date(value.createdAt) };
}

function fromOrganizationRow(value: typeof organizations.$inferSelect): Organization {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromProjectRow(value: typeof projects.$inferSelect): Project {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromApplicationRow(value: typeof applications.$inferSelect): Application {
  return {
    ...value,
    createdAt: value.createdAt.toISOString(),
    archivedAt: value.archivedAt?.toISOString() ?? null,
  };
}

function fromVersionRow(value: typeof applicationVersions.$inferSelect): ApplicationVersion {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromEnvironmentRow(value: typeof environments.$inferSelect): Environment {
  return {
    ...value,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
  };
}

function fromWorkflowRow(value: typeof workflows.$inferSelect): Workflow {
  return {
    ...value,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
    archivedAt: value.archivedAt?.toISOString() ?? null,
  };
}

function fromWorkflowVersionRow(value: typeof workflowVersions.$inferSelect): WorkflowVersion {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromDatasetRow(value: typeof datasets.$inferSelect): Dataset {
  return {
    ...value,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
    archivedAt: value.archivedAt?.toISOString() ?? null,
  };
}

function fromDatasetVersionRow(value: typeof datasetVersions.$inferSelect): DatasetVersion {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromRunRow(value: typeof runs.$inferSelect): Run {
  return {
    ...value,
    status: value.status as Run["status"],
    createdAt: value.createdAt.toISOString(),
    queuedAt: value.queuedAt?.toISOString() ?? null,
    acceptedAt: value.acceptedAt?.toISOString() ?? null,
    startedAt: value.startedAt?.toISOString() ?? null,
    finishedAt: value.finishedAt?.toISOString() ?? null,
  };
}

function fromRunSnapshotRow(value: typeof runSnapshots.$inferSelect): RunSnapshot {
  return { ...value, createdAt: value.createdAt.toISOString() };
}

function fromRunAttemptRow(value: typeof runAttempts.$inferSelect): RunAttempt {
  return {
    ...value,
    status: value.status as RunAttempt["status"],
    startedAt: value.startedAt.toISOString(),
    finishedAt: value.finishedAt?.toISOString() ?? null,
  };
}

function fromRunStepResultRow(value: typeof runStepResults.$inferSelect): RunStepResult {
  return {
    ...value,
    status: value.status as RunStepResult["status"],
    startedAt: value.startedAt.toISOString(),
    finishedAt: value.finishedAt.toISOString(),
  };
}

function fromRunArtifactRow(value: typeof runArtifacts.$inferSelect): RunArtifact {
  return {
    ...value,
    kind: value.kind as RunArtifact["kind"],
    createdAt: value.createdAt.toISOString(),
  };
}

function mapDatabaseError(error: unknown, conflictMessage: string): Error {
  if (error instanceof DomainError) return error;
  if (isPostgresError(error, "23505")) return new DomainError("CONFLICT", conflictMessage);
  if (isPostgresError(error, "23503")) {
    return new DomainError("RESOURCE_NOT_FOUND", "Parent resource not found");
  }
  return error instanceof Error ? error : new Error("Unknown database error");
}

function isPostgresError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function workflowScopeCondition(scope: WorkflowIdentity) {
  return and(
    eq(workflows.id, scope.workflowId),
    eq(workflows.organizationId, scope.organizationId),
    eq(workflows.projectId, scope.projectId),
    eq(workflows.applicationId, scope.applicationId),
  );
}

function revisionConflict(currentRevision: number): DomainError {
  return new DomainError("CONFLICT", "Workflow draft revision is stale", { currentRevision });
}

function datasetScopeCondition(scope: DatasetIdentity) {
  return and(
    eq(datasets.id, scope.datasetId),
    eq(datasets.organizationId, scope.organizationId),
    eq(datasets.projectId, scope.projectId),
  );
}

function datasetRevisionConflict(currentRevision: number): DomainError {
  return new DomainError("CONFLICT", "Dataset draft revision is stale", { currentRevision });
}
