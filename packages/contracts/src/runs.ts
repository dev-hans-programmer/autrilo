import { z } from "zod";
import { datasetDefinitionSchema } from "@flits/dataset";
import { workflowDefinitionSchema } from "@flits/workflow";

import { identifierSchema } from "./control-plane.js";

export const triggerRunRequestSchema = z
  .object({
    applicationId: identifierSchema,
    environmentId: identifierSchema,
    workflowId: identifierSchema,
    workflowVersion: z.number().int().positive(),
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

export type TriggerRunRequest = z.infer<typeof triggerRunRequestSchema>;
