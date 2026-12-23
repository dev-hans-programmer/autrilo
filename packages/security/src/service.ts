import { randomUUID } from "node:crypto";

import { hashPassword, randomToken, SecretCipher, tokenHash, verifyPassword } from "./crypto.js";
import type { ArtifactUrlSigner } from "./crypto.js";
import type {
  InvitationMetadata,
  InvitationPreview,
  MemberView,
  OrganizationInvitation,
  OrganizationRole,
  Permission,
  Principal,
  ProjectRole,
  RetentionPolicy,
  SecurityAuditEvent,
  SecurityOrganization,
  SecurityRepository,
  Session,
  User,
  VaultSecret,
  VaultSecretMetadata,
} from "./model.js";
import { roleAllows } from "./permissions.js";

export class SecurityError extends Error {
  constructor(
    readonly code:
      | "AUTHENTICATION_REQUIRED"
      | "INVALID_CREDENTIALS"
      | "ACCESS_DENIED"
      | "CONFLICT"
      | "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "SecurityError";
  }
}

export interface RequestMetadata {
  requestId: string;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

export class SecurityService {
  private readonly cipher: SecretCipher;

  constructor(
    private readonly repository: SecurityRepository,
    masterKey: string,
    readonly artifactSigner: ArtifactUrlSigner,
    private readonly sessionTtlMs = 7 * 24 * 60 * 60 * 1_000,
  ) {
    this.cipher = new SecretCipher(masterKey);
  }

  async register(
    input: {
      email: string;
      password: string;
      name: string;
      invitationToken?: string | undefined;
      organizationName?: string | undefined;
      organizationSlug?: string | undefined;
      projectName?: string | undefined;
      projectSlug?: string | undefined;
    },
    metadata: RequestMetadata,
  ) {
    const timestamp = new Date().toISOString();
    const user: User = {
      id: randomUUID(),
      email: normalizeEmail(input.email),
      name: input.name.trim(),
      passwordHash: await hashPassword(input.password),
      status: "active",
      emailVerifiedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const credential = this.createSession(user.id, timestamp, metadata);
    if (input.invitationToken) {
      const invitationHash = tokenHash(input.invitationToken);
      const invitation = await this.repository.getInvitationByTokenHash(invitationHash);
      assertInvitationAcceptable(invitation, user.email);
      const organizationId = await this.repository.registerWithInvitation({
        user,
        session: credential.session,
        invitationTokenHash: invitationHash,
        auditEvent: audit(metadata, {
          organizationId: invitation!.organizationId,
          actorId: user.id,
          action: "identity.registered",
          resourceType: "user",
          resourceId: user.id,
          data: { invitationId: invitation!.id },
        }),
      });
      return {
        user: publicUser(user),
        organizationId,
        token: credential.token,
        csrfToken: credential.csrfToken,
        expiresAt: credential.session.expiresAt,
      };
    }
    if (
      !input.organizationName ||
      !input.organizationSlug ||
      !input.projectName ||
      !input.projectSlug
    ) {
      throw new SecurityError("CONFLICT", "Organization and project details are required");
    }
    const organization = {
      id: randomUUID(),
      slug: normalizeSlug(input.organizationSlug),
      name: input.organizationName.trim(),
      createdAt: timestamp,
    };
    const project = {
      id: randomUUID(),
      organizationId: organization.id,
      slug: normalizeSlug(input.projectSlug),
      name: input.projectName.trim(),
      createdAt: timestamp,
    };
    await this.repository.register({
      user,
      session: credential.session,
      organization,
      project,
      auditEvent: audit(metadata, {
        organizationId: organization.id,
        projectId: project.id,
        actorId: user.id,
        action: "identity.registered",
        resourceType: "user",
        resourceId: user.id,
      }),
    });
    return {
      user: publicUser(user),
      organization,
      project,
      token: credential.token,
      csrfToken: credential.csrfToken,
      expiresAt: credential.session.expiresAt,
    };
  }

  async login(email: string, password: string, metadata: RequestMetadata) {
    const user = await this.repository.findUserByEmail(normalizeEmail(email));
    const valid = user
      ? await verifyPassword(password, user.passwordHash)
      : await hashPassword(password).then(() => false);
    if (!user || !valid || user.status !== "active") {
      await this.repository.appendSecurityAudit({
        ...audit(metadata, {
          ...(user ? { actorId: user.id } : {}),
          action: "identity.login",
          resourceType: "session",
          data: { email: normalizeEmail(email) },
        }),
        outcome: "failure",
      });
      throw new SecurityError("INVALID_CREDENTIALS", "Email or password is incorrect");
    }
    const timestamp = new Date().toISOString();
    const credential = this.createSession(user.id, timestamp, metadata);
    await this.repository.createSession(
      credential.session,
      audit(metadata, {
        actorId: user.id,
        action: "identity.login",
        resourceType: "session",
        resourceId: credential.session.id,
      }),
    );
    return {
      user: publicUser(user),
      token: credential.token,
      csrfToken: credential.csrfToken,
      expiresAt: credential.session.expiresAt,
    };
  }

  async authenticate(token: string | undefined): Promise<Principal> {
    if (!token) throw new SecurityError("AUTHENTICATION_REQUIRED", "Authentication is required");
    const found = await this.repository.findSession(tokenHash(token));
    if (
      !found ||
      found.session.revokedAt ||
      Date.parse(found.session.expiresAt) <= Date.now() ||
      found.user.status !== "active"
    ) {
      throw new SecurityError("AUTHENTICATION_REQUIRED", "Session is invalid or expired");
    }
    const now = new Date().toISOString();
    if (Date.now() - Date.parse(found.session.lastSeenAt) > 60_000) {
      await this.repository.touchSession(found.session.id, now);
    }
    return {
      user: publicUser(found.user),
      sessionId: found.session.id,
      sessionExpiresAt: found.session.expiresAt,
    };
  }

  async validateCsrf(sessionId: string, csrfToken: string | undefined): Promise<void> {
    if (!csrfToken) throw new SecurityError("ACCESS_DENIED", "CSRF token is required");
    const found = await this.repository.findSessionById(sessionId);
    if (!found || found.csrfHash !== tokenHash(csrfToken)) {
      throw new SecurityError("ACCESS_DENIED", "CSRF token is invalid");
    }
  }

  async logout(principal: Principal, metadata: RequestMetadata): Promise<void> {
    await this.repository.revokeSession(
      principal.sessionId,
      new Date().toISOString(),
      audit(metadata, {
        actorId: principal.user.id,
        action: "identity.logout",
        resourceType: "session",
        resourceId: principal.sessionId,
      }),
    );
  }

  listOrganizations(userId: string): Promise<SecurityOrganization[]> {
    return this.repository.listUserOrganizations(userId);
  }

  listAccessibleProjectIds(organizationId: string, userId: string): Promise<string[] | null> {
    return this.repository.listAccessibleProjectIds(organizationId, userId);
  }

  getOrganizationQuota(organizationId: string) {
    return this.repository.getOrganizationQuota(organizationId);
  }

  getRetentionPolicy(organizationId: string, projectId: string) {
    return this.repository.getRetentionPolicy(organizationId, projectId);
  }

  listAuditEvents(organizationId: string, projectId: string | undefined, limit: number) {
    return this.repository.listAuditEvents(organizationId, projectId, limit);
  }

  async ensureOrganizationMember(principal: Principal, organizationId: string): Promise<void> {
    const membership = await this.repository.getOrganizationMembership(
      organizationId,
      principal.user.id,
    );
    if (!membership) throw new SecurityError("NOT_FOUND", "Resource not found");
  }

  addOrganizationOwner(organizationId: string, userId: string): Promise<void> {
    return this.repository.addOrganizationOwner(organizationId, userId, new Date().toISOString());
  }

  async authorize(
    principal: Principal,
    organizationId: string,
    projectId: string | undefined,
    permission: Permission,
  ): Promise<void> {
    const organization = await this.repository.getOrganizationMembership(
      organizationId,
      principal.user.id,
    );
    if (!organization) throw new SecurityError("NOT_FOUND", "Resource not found");
    if (projectId && !(await this.repository.projectExists(organizationId, projectId))) {
      throw new SecurityError("NOT_FOUND", "Resource not found");
    }
    const project = projectId
      ? await this.repository.getProjectMembership(organizationId, projectId, principal.user.id)
      : null;
    if (!roleAllows(permission, organization.role, project?.role)) {
      throw new SecurityError("ACCESS_DENIED", "You do not have permission for this operation");
    }
  }

  listMembers(organizationId: string): Promise<MemberView[]> {
    return this.repository.listMembers(organizationId);
  }

  async previewInvitation(token: string): Promise<InvitationPreview> {
    const preview = await this.repository.getInvitationPreview(tokenHash(token));
    if (!preview) throw new SecurityError("NOT_FOUND", "Invitation not found");
    return preview;
  }

  async createInvitation(
    principal: Principal,
    organizationId: string,
    input: {
      email: string;
      organizationRole: OrganizationRole;
      projectRoles: Array<{ projectId: string; role: ProjectRole }>;
      expiresInDays: number;
    },
    metadata: RequestMetadata,
  ): Promise<{ invitation: InvitationMetadata; token: string }> {
    for (const project of input.projectRoles) {
      if (!(await this.repository.projectExists(organizationId, project.projectId))) {
        throw new SecurityError("NOT_FOUND", "Project not found");
      }
    }
    const createdAt = new Date().toISOString();
    const token = randomToken();
    const invitation: OrganizationInvitation = {
      id: randomUUID(),
      organizationId,
      email: normalizeEmail(input.email),
      tokenHash: tokenHash(token),
      organizationRole: input.organizationRole,
      projectRoles: input.projectRoles,
      expiresAt: new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString(),
      acceptedAt: null,
      acceptedBy: null,
      revokedAt: null,
      createdBy: principal.user.id,
      createdAt,
    };
    const saved = await this.repository.createInvitation(
      invitation,
      audit(metadata, {
        organizationId,
        actorId: principal.user.id,
        action: "invitation.created",
        resourceType: "invitation",
        resourceId: invitation.id,
        data: {
          email: invitation.email,
          organizationRole: invitation.organizationRole,
          projectRoles: invitation.projectRoles,
          expiresAt: invitation.expiresAt,
        },
      }),
    );
    return { invitation: invitationMetadata(saved), token };
  }

  async listInvitations(organizationId: string): Promise<InvitationMetadata[]> {
    return (await this.repository.listInvitations(organizationId)).map(invitationMetadata);
  }

  async rotateInvitation(
    principal: Principal,
    organizationId: string,
    invitationId: string,
    expiresInDays: number,
    metadata: RequestMetadata,
  ): Promise<{ token: string; expiresAt: string }> {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();
    await this.repository.rotateInvitation(
      organizationId,
      invitationId,
      tokenHash(token),
      expiresAt,
      audit(metadata, {
        organizationId,
        actorId: principal.user.id,
        action: "invitation.rotated",
        resourceType: "invitation",
        resourceId: invitationId,
        data: { expiresAt },
      }),
    );
    return { token, expiresAt };
  }

  async revokeInvitation(
    principal: Principal,
    organizationId: string,
    invitationId: string,
    metadata: RequestMetadata,
  ): Promise<void> {
    await this.repository.revokeInvitation(
      organizationId,
      invitationId,
      new Date().toISOString(),
      audit(metadata, {
        organizationId,
        actorId: principal.user.id,
        action: "invitation.revoked",
        resourceType: "invitation",
        resourceId: invitationId,
      }),
    );
  }

  async acceptInvitation(
    principal: Principal,
    token: string,
    metadata: RequestMetadata,
  ): Promise<string> {
    const value = tokenHash(token);
    const invitation = await this.repository.getInvitationByTokenHash(value);
    if (invitation?.acceptedBy === principal.user.id) return invitation.organizationId;
    assertInvitationAcceptable(invitation, principal.user.email);
    return this.repository.acceptInvitation(
      value,
      principal.user.id,
      principal.user.email,
      new Date().toISOString(),
      audit(metadata, {
        organizationId: invitation!.organizationId,
        actorId: principal.user.id,
        action: "invitation.accepted",
        resourceType: "invitation",
        resourceId: invitation!.id,
      }),
    );
  }

  async setOrganizationRole(
    principal: Principal,
    organizationId: string,
    userId: string,
    role: OrganizationRole,
    metadata: RequestMetadata,
  ): Promise<void> {
    const current = await this.repository.getOrganizationMembership(organizationId, userId);
    if (current?.role === "owner" && role !== "owner") {
      const owners = await this.repository.countOrganizationOwners(organizationId);
      if (owners <= 1) throw new SecurityError("CONFLICT", "An organization must keep an owner");
    }
    const timestamp = new Date().toISOString();
    await this.repository.upsertOrganizationMembership(
      { organizationId, userId, role, createdAt: timestamp, updatedAt: timestamp },
      audit(metadata, {
        organizationId,
        actorId: principal.user.id,
        action: "membership.organization.updated",
        resourceType: "user",
        resourceId: userId,
        data: { role },
      }),
    );
  }

  async addOrganizationMemberByEmail(
    principal: Principal,
    organizationId: string,
    email: string,
    role: OrganizationRole,
    metadata: RequestMetadata,
  ): Promise<MemberView> {
    const user = await this.repository.findUserByEmail(normalizeEmail(email));
    if (!user) throw new SecurityError("NOT_FOUND", "Registered user not found");
    await this.setOrganizationRole(principal, organizationId, user.id, role, metadata);
    const member = (await this.repository.listMembers(organizationId)).find(
      (candidate) => candidate.userId === user.id,
    );
    if (!member) throw new SecurityError("NOT_FOUND", "Member not found");
    return member;
  }

  async removeOrganizationMember(
    principal: Principal,
    organizationId: string,
    userId: string,
    metadata: RequestMetadata,
  ): Promise<void> {
    if (userId === principal.user.id) {
      throw new SecurityError("CONFLICT", "You cannot remove your own membership here");
    }
    const current = await this.repository.getOrganizationMembership(organizationId, userId);
    if (!current) throw new SecurityError("NOT_FOUND", "Organization member not found");
    if (current.role === "owner") {
      const owners = await this.repository.countOrganizationOwners(organizationId);
      if (owners <= 1) throw new SecurityError("CONFLICT", "An organization must keep an owner");
    }
    await this.repository.removeOrganizationMembership(
      organizationId,
      userId,
      audit(metadata, {
        organizationId,
        actorId: principal.user.id,
        action: "membership.organization.removed",
        resourceType: "user",
        resourceId: userId,
        data: { previousRole: current.role },
      }),
    );
  }

  async setProjectRole(
    principal: Principal,
    organizationId: string,
    projectId: string,
    userId: string,
    role: ProjectRole,
    metadata: RequestMetadata,
  ): Promise<void> {
    const timestamp = new Date().toISOString();
    await this.repository.upsertProjectMembership(
      { organizationId, projectId, userId, role, createdAt: timestamp, updatedAt: timestamp },
      audit(metadata, {
        organizationId,
        projectId,
        actorId: principal.user.id,
        action: "membership.project.updated",
        resourceType: "user",
        resourceId: userId,
        data: { role },
      }),
    );
  }

  async putSecret(
    principal: Principal,
    organizationId: string,
    projectId: string,
    input: { id?: string; name: string; value: string },
    metadata: RequestMetadata,
  ): Promise<VaultSecretMetadata> {
    const id = input.id ?? randomUUID();
    const timestamp = new Date().toISOString();
    const context = `${organizationId}:${projectId}:${id}`;
    const encrypted = this.cipher.encrypt(input.value, context);
    const saved = await this.repository.putSecret(
      {
        id,
        organizationId,
        projectId,
        name: input.name.trim(),
        ...encrypted,
        keyVersion: 1,
        createdBy: principal.user.id,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
      },
      audit(metadata, {
        organizationId,
        projectId,
        actorId: principal.user.id,
        action: input.id ? "secret.rotated" : "secret.created",
        resourceType: "secret",
        resourceId: id,
      }),
    );
    return secretMetadata(saved);
  }

  async resolveSecret(reference: string): Promise<string> {
    const match = /^vault:\/\/([0-9a-f-]+)\/([0-9a-f-]+)\/([0-9a-f-]+)$/i.exec(reference);
    if (!match) throw new SecurityError("NOT_FOUND", "Secret reference is invalid");
    const organizationId = match[1]!;
    const projectId = match[2]!;
    const secretId = match[3]!;
    const secret = await this.repository.getSecretById(organizationId, projectId, secretId);
    if (!secret || secret.deletedAt) throw new SecurityError("NOT_FOUND", "Secret not found");
    return this.cipher.decrypt(secret, `${organizationId}:${projectId}:${secretId}`);
  }

  async listSecrets(organizationId: string, projectId: string): Promise<VaultSecretMetadata[]> {
    return (await this.repository.listSecrets(organizationId, projectId)).map(secretMetadata);
  }

  async deleteSecret(
    principal: Principal,
    organizationId: string,
    projectId: string,
    secretId: string,
    metadata: RequestMetadata,
  ): Promise<void> {
    await this.repository.deleteSecret(
      organizationId,
      projectId,
      secretId,
      new Date().toISOString(),
      audit(metadata, {
        organizationId,
        projectId,
        actorId: principal.user.id,
        action: "secret.deleted",
        resourceType: "secret",
        resourceId: secretId,
      }),
    );
  }

  async putRetentionPolicy(
    principal: Principal,
    policy: Omit<RetentionPolicy, "updatedBy" | "updatedAt">,
    metadata: RequestMetadata,
  ): Promise<RetentionPolicy> {
    const value = {
      ...policy,
      updatedBy: principal.user.id,
      updatedAt: new Date().toISOString(),
    };
    return this.repository.putRetentionPolicy(
      value,
      audit(metadata, {
        organizationId: policy.organizationId,
        projectId: policy.projectId,
        actorId: principal.user.id,
        action: "retention.updated",
        resourceType: "project",
        resourceId: policy.projectId,
        data: {
          runDays: policy.runDays,
          artifactDays: policy.artifactDays,
          auditDays: policy.auditDays,
        },
      }),
    );
  }

  private createSession(userId: string, timestamp: string, metadata: RequestMetadata) {
    const token = randomToken();
    const csrfToken = randomToken();
    const session: Session = {
      id: randomUUID(),
      userId,
      tokenHash: tokenHash(token),
      csrfHash: tokenHash(csrfToken),
      expiresAt: new Date(Date.parse(timestamp) + this.sessionTtlMs).toISOString(),
      lastSeenAt: timestamp,
      revokedAt: null,
      ipAddress: metadata.ipAddress ?? null,
      userAgent: metadata.userAgent?.slice(0, 500) ?? null,
      createdAt: timestamp,
    };
    return { token, csrfToken, session };
  }
}

function publicUser(user: User) {
  const { passwordHash: _passwordHash, ...publicValue } = user;
  return publicValue;
}

function secretMetadata(secret: VaultSecret): VaultSecretMetadata {
  const { ciphertext: _ciphertext, iv: _iv, authTag: _authTag, ...metadata } = secret;
  return {
    ...metadata,
    reference: `vault://${secret.organizationId}/${secret.projectId}/${secret.id}`,
  };
}

function invitationMetadata(invitation: OrganizationInvitation): InvitationMetadata {
  const { tokenHash: _tokenHash, ...metadata } = invitation;
  return metadata;
}

function assertInvitationAcceptable(
  invitation: OrganizationInvitation | null,
  email: string,
): asserts invitation is OrganizationInvitation {
  if (!invitation) throw new SecurityError("NOT_FOUND", "Invitation not found");
  if (invitation.revokedAt) throw new SecurityError("CONFLICT", "Invitation has been revoked");
  if (invitation.acceptedAt) throw new SecurityError("CONFLICT", "Invitation was already used");
  if (Date.parse(invitation.expiresAt) <= Date.now()) {
    throw new SecurityError("CONFLICT", "Invitation has expired");
  }
  if (invitation.email !== normalizeEmail(email)) {
    throw new SecurityError("ACCESS_DENIED", "Invitation belongs to another email address");
  }
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}

function audit(
  metadata: RequestMetadata,
  input: {
    organizationId?: string;
    projectId?: string;
    actorId?: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    data?: Record<string, unknown>;
  },
): SecurityAuditEvent {
  return {
    id: randomUUID(),
    organizationId: input.organizationId ?? null,
    projectId: input.projectId ?? null,
    actorId: input.actorId ?? null,
    action: input.action,
    outcome: "success",
    resourceType: input.resourceType,
    resourceId: input.resourceId ?? null,
    ipAddress: metadata.ipAddress ?? null,
    userAgent: metadata.userAgent?.slice(0, 500) ?? null,
    requestId: metadata.requestId,
    data: input.data ?? {},
    createdAt: new Date().toISOString(),
  };
}
