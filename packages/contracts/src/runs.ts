import { z } from "zod";
import { datasetDefinitionSchema } from "@autrilo/dataset";
import { workflowDefinitionSchema } from "@autrilo/workflow";

import { identifierSchema } from "./control-plane.js";

export const browserEngineSchema = z.enum(["chromium", "firefox", "webkit"]);

export const saveRunConfigurationRequestSchema = z
  .object({
    applicationId: identifierSchema,
    name: z.string().trim().min(1).max(120),
    environmentId: identifierSchema,
    workflowId: identifierSchema,
    datasetId: identifierSchema.nullable().optional(),
    browser: browserEngineSchema,
    authState: z.string().min(20).max(250_000).optional(),
  })
  .strict();

export const runConfigurationSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  name: z.string(),
  environmentId: identifierSchema,
  workflowId: identifierSchema,
  datasetId: identifierSchema.nullable(),
  browser: browserEngineSchema,
  authState: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const runConfigurationListResponseSchema = z.object({
  items: z.array(runConfigurationSchema),
});

export const triggerRunRequestSchema = z
  .object({
    applicationId: identifierSchema,
    environmentId: identifierSchema,
    workflowId: identifierSchema,
    workflowVersion: z.number().int().positive(),
    browser: browserEngineSchema.default("chromium"),
    authState: z.string().min(20).max(250_000).optional(),
    dataset: z
      .object({
        datasetId: identifierSchema,
        version: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const runStatusSchema = z.enum([
  "pending",
  "queued",
  "accepted",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export const runSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  environmentId: identifierSchema,
  workflowId: identifierSchema,
  workflowVersion: z.number().int().positive(),
  datasetId: identifierSchema.nullable(),
  datasetVersion: z.number().int().positive().nullable(),
  status: runStatusSchema,
  idempotencyKey: z.string().min(1).max(200),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  requestedBy: z.string().min(1).max(255),
  queueJobId: z.string().nullable(),
  workerId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  queuedAt: z.iso.datetime().nullable(),
  acceptedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
});

export const runManifestSchema = z.object({
  schemaVersion: z.literal(1),
  application: z.object({
    id: identifierSchema,
    version: z.number().int().positive(),
    allowedDomains: z.array(z.url()),
    pluginPackage: z.string().nullable(),
    pluginVersion: z.string().nullable(),
  }),
  environment: z.object({
    id: identifierSchema,
    revision: z.number().int().positive(),
    baseUrl: z.url(),
    variables: z.record(z.string(), z.string()),
    secretReferences: z.record(z.string(), z.string()),
  }),
  execution: z
    .object({ browser: browserEngineSchema, authState: z.string().nullable() })
    .default({ browser: "chromium", authState: null }),
  workflow: z.object({
    id: identifierSchema,
    version: z.number().int().positive(),
    sourceRevision: z.number().int().positive(),
    definition: workflowDefinitionSchema,
  }),
  dataset: z
    .object({
      id: identifierSchema,
      version: z.number().int().positive(),
      sourceRevision: z.number().int().positive(),
      contentHash: z.string().regex(/^[a-f0-9]{64}$/),
      rowCount: z.number().int().positive(),
      definition: datasetDefinitionSchema,
    })
    .nullable(),
});

export const runSnapshotSchema = z.object({
  id: identifierSchema,
  runId: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  manifest: runManifestSchema,
  manifestHash: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.iso.datetime(),
});

export const runCreationSchema = z.object({
  run: runSchema,
  snapshot: runSnapshotSchema,
  created: z.boolean(),
});

export const runListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export const runListResponseSchema = z.object({
  items: z.array(runSchema),
  nextCursor: z.string().optional(),
});

export const runStepResultSchema = z.object({
  id: identifierSchema,
  attemptId: identifierSchema,
  runId: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  stepId: z.string().min(1).max(80),
  stepIndex: z.number().int().nonnegative(),
  stepType: z.string().min(1).max(80),
  status: z.enum(["succeeded", "failed"]),
  output: z.string().nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative(),
});

export const runArtifactSchema = z.object({
  id: identifierSchema,
  attemptId: identifierSchema,
  runId: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  stepId: z.string().nullable(),
  name: z.string().min(1).max(120),
  kind: z.enum(["screenshot", "download"]),
  contentType: z.string().min(1),
  storageKey: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.iso.datetime(),
});

export const runAttemptSchema = z.object({
  id: identifierSchema,
  runId: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  caseIndex: z.number().int().nonnegative(),
  datasetRowIndex: z.number().int().nonnegative().nullable(),
  attemptNumber: z.number().int().positive(),
  status: z.enum(["running", "succeeded", "failed"]),
  workerId: z.string().min(1).max(255),
  outputs: z.record(z.string(), z.string()),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  steps: z.array(runStepResultSchema),
  artifacts: z.array(runArtifactSchema),
});

export const runExecutionDetailsSchema = z.object({
  runId: identifierSchema,
  status: runStatusSchema,
  attempts: z.array(runAttemptSchema),
});

export type TriggerRunRequest = z.infer<typeof triggerRunRequestSchema>;
export type BrowserEngine = z.infer<typeof browserEngineSchema>;
export type SaveRunConfigurationRequest = z.infer<typeof saveRunConfigurationRequestSchema>;
export type RunConfiguration = z.infer<typeof runConfigurationSchema>;
export type Run = z.infer<typeof runSchema>;
export type RunCreation = z.infer<typeof runCreationSchema>;
export type RunListResponse = z.infer<typeof runListResponseSchema>;
export type RunExecutionDetails = z.infer<typeof runExecutionDetailsSchema>;
