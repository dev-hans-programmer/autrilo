import type {
  Application,
  ApplicationRegistration,
  ApplicationVersion,
  ControlPlaneRepository,
  CreateEnvironmentRecord,
  CreateOrganizationRecord,
  CreateProjectRecord,
  Environment,
  Organization,
  Project,
  RegisterApplicationRecord,
} from "@flits/domain";
import { DomainError } from "@flits/domain";
import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import {
  applicationVersions,
  applications,
  auditEvents,
  environments,
  organizations,
  projects,
  schema,
} from "./schema.js";

export interface PostgresRepositoryOptions {
  connectionString: string;
  maxConnections?: number | undefined;
  connectionTimeoutMillis?: number | undefined;
}

export class PostgresControlPlaneRepository implements ControlPlaneRepository {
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

  async isReady(): Promise<boolean> {
    try {
      await this.database.execute(sql`select 1`);
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function toOrganizationRow(value: Organization) {
  return { ...value, createdAt: new Date(value.createdAt) };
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

function toAuditRow(value: RegisterApplicationRecord["auditEvent"]) {
  return { ...value, createdAt: new Date(value.createdAt) };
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
