import {
  bigint,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  text,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { WorkflowDefinition } from "@autrilo/workflow";
import type { DatasetDefinition } from "@autrilo/dataset";
import type { RunManifest } from "@autrilo/domain";
import type { PersistedRecorderState } from "@autrilo/contracts";
import type { ProjectRole } from "@autrilo/security";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    email: varchar("email", { length: 320 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    status: varchar("status", { length: 32 }).notNull().default("active"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    csrfHash: varchar("csrf_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: varchar("user_agent", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("user_sessions_token_hash_unique").on(table.tokenHash),
    index("user_sessions_user_expiry_idx").on(table.userId, table.expiresAt),
  ],
);

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [uniqueIndex("organizations_slug_unique").on(table.slug)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("projects_organization_slug_unique").on(table.organizationId, table.slug),
    unique("projects_organization_id_id_unique").on(table.organizationId, table.id),
  ],
);

export const organizationMemberships = pgTable(
  "organization_memberships",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 32 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    index("organization_memberships_user_idx").on(table.userId, table.organizationId),
  ],
);

export const projectMemberships = pgTable(
  "project_memberships",
  {
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 32 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index("project_memberships_user_idx").on(table.userId, table.projectId),
    foreignKey({
      name: "project_memberships_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
  ],
);

export const organizationInvitations = pgTable(
  "organization_invitations",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 320 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    organizationRole: varchar("organization_role", { length: 32 }).notNull(),
    projectRoles: jsonb("project_roles")
      .$type<Array<{ projectId: string; role: ProjectRole }>>()
      .notNull()
      .default([]),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("organization_invitations_token_unique").on(table.tokenHash),
    index("organization_invitations_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export const vaultSecrets = pgTable(
  "vault_secrets",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: varchar("iv", { length: 64 }).notNull(),
    authTag: varchar("auth_tag", { length: 64 }).notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("vault_secrets_project_name_unique").on(table.projectId, table.name),
    index("vault_secrets_scope_idx").on(table.organizationId, table.projectId),
    foreignKey({
      name: "vault_secrets_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const retentionPolicies = pgTable(
  "retention_policies",
  {
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    runDays: integer("run_days").notNull().default(90),
    artifactDays: integer("artifact_days").notNull().default(30),
    auditDays: integer("audit_days").notNull().default(365),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.projectId] }),
    foreignKey({
      name: "retention_policies_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("cascade"),
  ],
);

export const organizationQuotas = pgTable("organization_quotas", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  requestsPerMinute: integer("requests_per_minute").notNull().default(1_200),
  runsPerDay: integer("runs_per_day").notNull().default(100),
  concurrentRuns: integer("concurrent_runs").notNull().default(5),
  storageBytes: bigint("storage_bytes", { mode: "number" }).notNull().default(10_737_418_240),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    draftRevision: integer("draft_revision").notNull().default(1),
    currentVersion: integer("current_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("applications_project_slug_unique").on(table.projectId, table.slug),
    unique("applications_scope_id_unique").on(table.organizationId, table.projectId, table.id),
    index("applications_scope_created_idx").on(
      table.organizationId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "applications_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const applicationVersions = pgTable(
  "application_versions",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    version: integer("version").notNull(),
    allowedDomains: jsonb("allowed_domains").$type<string[]>().notNull(),
    pluginPackage: varchar("plugin_package", { length: 255 }),
    pluginVersion: varchar("plugin_version", { length: 100 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("application_versions_application_version_unique").on(
      table.applicationId,
      table.version,
    ),
    uniqueIndex("application_versions_scope_version_unique").on(
      table.organizationId,
      table.projectId,
      table.applicationId,
      table.version,
    ),
    foreignKey({
      name: "application_versions_application_scope_fk",
      columns: [table.organizationId, table.projectId, table.applicationId],
      foreignColumns: [applications.organizationId, applications.projectId, applications.id],
    }).onDelete("restrict"),
  ],
);

export const environments = pgTable(
  "environments",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    baseUrl: varchar("base_url", { length: 2048 }).notNull(),
    variables: jsonb("variables").$type<Record<string, string>>().notNull().default({}),
    secretReferences: jsonb("secret_references")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("environments_application_name_unique").on(table.applicationId, table.name),
    foreignKey({
      name: "environments_application_scope_fk",
      columns: [table.organizationId, table.projectId, table.applicationId],
      foreignColumns: [applications.organizationId, applications.projectId, applications.id],
    }).onDelete("restrict"),
  ],
);

export const recorderSessionStates = pgTable(
  "recorder_session_states",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    status: varchar("status", { length: 32 }).notNull(),
    stepRevision: integer("step_revision").notNull(),
    snapshot: jsonb("snapshot").$type<PersistedRecorderState>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("recorder_states_scope_updated_idx").on(
      table.organizationId,
      table.projectId,
      table.applicationId,
      table.updatedAt,
    ),
    index("recorder_states_expiry_idx").on(table.expiresAt),
    foreignKey({
      name: "recorder_states_application_scope_fk",
      columns: [table.organizationId, table.projectId, table.applicationId],
      foreignColumns: [applications.organizationId, applications.projectId, applications.id],
    }).onDelete("restrict"),
  ],
);

export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    draftRevision: integer("draft_revision").notNull().default(1),
    draftDefinition: jsonb("draft_definition").$type<WorkflowDefinition>().notNull(),
    currentVersion: integer("current_version"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("workflows_application_slug_unique").on(table.applicationId, table.slug),
    unique("workflows_scope_id_unique").on(
      table.organizationId,
      table.projectId,
      table.applicationId,
      table.id,
    ),
    index("workflows_scope_created_idx").on(
      table.organizationId,
      table.projectId,
      table.applicationId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "workflows_application_scope_fk",
      columns: [table.organizationId, table.projectId, table.applicationId],
      foreignColumns: [applications.organizationId, applications.projectId, applications.id],
    }).onDelete("restrict"),
  ],
);

export const workflowVersions = pgTable(
  "workflow_versions",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    workflowId: uuid("workflow_id").notNull(),
    applicationVersion: integer("application_version").notNull(),
    version: integer("version").notNull(),
    sourceRevision: integer("source_revision").notNull(),
    definition: jsonb("definition").$type<WorkflowDefinition>().notNull(),
    publishedBy: varchar("published_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("workflow_versions_workflow_version_unique").on(table.workflowId, table.version),
    foreignKey({
      name: "workflow_versions_application_version_scope_fk",
      columns: [
        table.organizationId,
        table.projectId,
        table.applicationId,
        table.applicationVersion,
      ],
      foreignColumns: [
        applicationVersions.organizationId,
        applicationVersions.projectId,
        applicationVersions.applicationId,
        applicationVersions.version,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "workflow_versions_workflow_scope_fk",
      columns: [table.organizationId, table.projectId, table.applicationId, table.workflowId],
      foreignColumns: [
        workflows.organizationId,
        workflows.projectId,
        workflows.applicationId,
        workflows.id,
      ],
    }).onDelete("restrict"),
  ],
);

export const datasets = pgTable(
  "datasets",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    draftRevision: integer("draft_revision").notNull().default(1),
    draftDefinition: jsonb("draft_definition").$type<DatasetDefinition>().notNull(),
    currentVersion: integer("current_version"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("datasets_project_slug_unique").on(table.projectId, table.slug),
    unique("datasets_scope_id_unique").on(table.organizationId, table.projectId, table.id),
    index("datasets_scope_created_idx").on(
      table.organizationId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "datasets_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const datasetVersions = pgTable(
  "dataset_versions",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    datasetId: uuid("dataset_id").notNull(),
    version: integer("version").notNull(),
    sourceRevision: integer("source_revision").notNull(),
    definition: jsonb("definition").$type<DatasetDefinition>().notNull(),
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    rowCount: integer("row_count").notNull(),
    byteSize: integer("byte_size").notNull(),
    publishedBy: varchar("published_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("dataset_versions_dataset_version_unique").on(table.datasetId, table.version),
    foreignKey({
      name: "dataset_versions_dataset_scope_fk",
      columns: [table.organizationId, table.projectId, table.datasetId],
      foreignColumns: [datasets.organizationId, datasets.projectId, datasets.id],
    }).onDelete("restrict"),
  ],
);

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    environmentId: uuid("environment_id").notNull(),
    workflowId: uuid("workflow_id").notNull(),
    workflowVersion: integer("workflow_version").notNull(),
    datasetId: uuid("dataset_id"),
    datasetVersion: integer("dataset_version"),
    status: varchar("status", { length: 32 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    requestedBy: varchar("requested_by", { length: 255 }).notNull(),
    queueJobId: varchar("queue_job_id", { length: 255 }),
    workerId: varchar("worker_id", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    queuedAt: timestamp("queued_at", { withTimezone: true, mode: "date" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    unique("runs_scope_id_unique").on(table.organizationId, table.projectId, table.id),
    uniqueIndex("runs_project_idempotency_unique").on(table.projectId, table.idempotencyKey),
    index("runs_scope_created_idx").on(
      table.organizationId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "runs_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const runConfigurations = pgTable(
  "run_configurations",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    environmentId: uuid("environment_id").notNull(),
    workflowId: uuid("workflow_id").notNull(),
    datasetId: uuid("dataset_id"),
    browser: varchar("browser", { length: 20 }).notNull(),
    authState: text("auth_state"),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("run_configurations_application_updated_idx").on(table.applicationId, table.updatedAt),
    uniqueIndex("run_configurations_application_name_unique").on(table.applicationId, table.name),
    foreignKey({
      name: "run_configurations_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const runSnapshots = pgTable(
  "run_snapshots",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    manifest: jsonb("manifest").$type<RunManifest>().notNull(),
    manifestHash: varchar("manifest_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("run_snapshots_run_unique").on(table.runId),
    foreignKey({
      name: "run_snapshots_run_scope_fk",
      columns: [table.organizationId, table.projectId, table.runId],
      foreignColumns: [runs.organizationId, runs.projectId, runs.id],
    }).onDelete("restrict"),
  ],
);

export const runAttempts = pgTable(
  "run_attempts",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    caseIndex: integer("case_index").notNull(),
    datasetRowIndex: integer("dataset_row_index"),
    attemptNumber: integer("attempt_number").notNull(),
    status: varchar("status", { length: 32 }).notNull(),
    workerId: varchar("worker_id", { length: 255 }).notNull(),
    outputs: jsonb("outputs").$type<Record<string, string>>().notNull().default({}),
    errorCode: varchar("error_code", { length: 120 }),
    errorMessage: varchar("error_message", { length: 2_000 }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    unique("run_attempts_scope_id_unique").on(
      table.organizationId,
      table.projectId,
      table.runId,
      table.id,
    ),
    uniqueIndex("run_attempts_case_number_unique").on(
      table.runId,
      table.caseIndex,
      table.attemptNumber,
    ),
    index("run_attempts_run_case_idx").on(table.runId, table.caseIndex, table.attemptNumber),
    foreignKey({
      name: "run_attempts_run_scope_fk",
      columns: [table.organizationId, table.projectId, table.runId],
      foreignColumns: [runs.organizationId, runs.projectId, runs.id],
    }).onDelete("restrict"),
  ],
);

export const runStepResults = pgTable(
  "run_step_results",
  {
    id: uuid("id").primaryKey(),
    attemptId: uuid("attempt_id").notNull(),
    runId: uuid("run_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    stepId: varchar("step_id", { length: 80 }).notNull(),
    stepIndex: integer("step_index").notNull(),
    stepType: varchar("step_type", { length: 80 }).notNull(),
    status: varchar("status", { length: 32 }).notNull(),
    output: varchar("output", { length: 10_000 }),
    errorCode: varchar("error_code", { length: 120 }),
    errorMessage: varchar("error_message", { length: 2_000 }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }).notNull(),
    durationMs: integer("duration_ms").notNull(),
  },
  (table) => [
    uniqueIndex("run_step_results_attempt_index_unique").on(table.attemptId, table.stepIndex),
    index("run_step_results_run_attempt_idx").on(table.runId, table.attemptId, table.stepIndex),
    foreignKey({
      name: "run_step_results_attempt_scope_fk",
      columns: [table.organizationId, table.projectId, table.runId, table.attemptId],
      foreignColumns: [
        runAttempts.organizationId,
        runAttempts.projectId,
        runAttempts.runId,
        runAttempts.id,
      ],
    }).onDelete("restrict"),
  ],
);

export const runArtifacts = pgTable(
  "run_artifacts",
  {
    id: uuid("id").primaryKey(),
    attemptId: uuid("attempt_id").notNull(),
    runId: uuid("run_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    stepId: varchar("step_id", { length: 80 }),
    name: varchar("name", { length: 120 }).notNull(),
    kind: varchar("kind", { length: 80 }).notNull(),
    contentType: varchar("content_type", { length: 255 }).notNull(),
    storageKey: varchar("storage_key", { length: 1_000 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    checksum: varchar("checksum", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("run_artifacts_storage_key_unique").on(table.storageKey),
    index("run_artifacts_run_attempt_idx").on(table.runId, table.attemptId, table.createdAt),
    foreignKey({
      name: "run_artifacts_attempt_scope_fk",
      columns: [table.organizationId, table.projectId, table.runId, table.attemptId],
      foreignColumns: [
        runAttempts.organizationId,
        runAttempts.projectId,
        runAttempts.runId,
        runAttempts.id,
      ],
    }).onDelete("restrict"),
  ],
);

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    runId: uuid("run_id").notNull(),
    eventType: varchar("event_type", { length: 120 }).notNull(),
    status: varchar("status", { length: 32 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true, mode: "date" }).notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true, mode: "date" }),
    processedAt: timestamp("processed_at", { withTimezone: true, mode: "date" }),
    lastError: varchar("last_error", { length: 1_000 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("outbox_run_dispatch_unique").on(table.runId, table.eventType),
    index("outbox_pending_available_idx").on(table.status, table.availableAt, table.createdAt),
    foreignKey({
      name: "outbox_run_scope_fk",
      columns: [table.organizationId, table.projectId, table.runId],
      foreignColumns: [runs.organizationId, runs.projectId, runs.id],
    }).onDelete("restrict"),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id"),
    actorId: varchar("actor_id", { length: 255 }).notNull(),
    action: varchar("action", { length: 120 }).notNull(),
    resourceType: varchar("resource_type", { length: 120 }).notNull(),
    resourceId: uuid("resource_id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("audit_events_organization_created_idx").on(table.organizationId, table.createdAt),
    index("audit_events_resource_idx").on(table.resourceType, table.resourceId),
    foreignKey({
      name: "audit_events_project_scope_fk",
      columns: [table.organizationId, table.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete("restrict"),
  ],
);

export const securityAuditEvents = pgTable(
  "security_audit_events",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id"),
    projectId: uuid("project_id"),
    actorId: uuid("actor_id"),
    action: varchar("action", { length: 120 }).notNull(),
    outcome: varchar("outcome", { length: 20 }).notNull(),
    resourceType: varchar("resource_type", { length: 120 }).notNull(),
    resourceId: uuid("resource_id"),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: varchar("user_agent", { length: 500 }),
    requestId: varchar("request_id", { length: 255 }).notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("security_audit_org_created_idx").on(table.organizationId, table.createdAt),
    index("security_audit_actor_created_idx").on(table.actorId, table.createdAt),
  ],
);

export const schema = {
  users,
  userSessions,
  organizations,
  projects,
  organizationMemberships,
  projectMemberships,
  organizationInvitations,
  vaultSecrets,
  retentionPolicies,
  organizationQuotas,
  applications,
  applicationVersions,
  environments,
  recorderSessionStates,
  workflows,
  workflowVersions,
  datasets,
  datasetVersions,
  runs,
  runConfigurations,
  runSnapshots,
  runAttempts,
  runStepResults,
  runArtifacts,
  outboxEvents,
  auditEvents,
  securityAuditEvents,
};
