import { datasetDefinitionSchema } from "@autrilo/dataset";
import { z } from "zod";

import { displayNameSchema, identifierSchema, slugSchema } from "./control-plane.js";

export const createDatasetRequestSchema = z
  .object({
    slug: slugSchema,
    name: displayNameSchema,
    definition: datasetDefinitionSchema,
  })
  .strict();

export const updateDatasetDraftRequestSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    name: displayNameSchema.optional(),
    definition: datasetDefinitionSchema,
  })
  .strict();

export const publishDatasetRequestSchema = z
  .object({ expectedRevision: z.number().int().positive() })
  .strict();

export const datasetSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  slug: slugSchema,
  name: displayNameSchema,
  draftRevision: z.number().int().positive(),
  draftDefinition: datasetDefinitionSchema,
  currentVersion: z.number().int().positive().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});

export const datasetVersionSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  datasetId: identifierSchema,
  version: z.number().int().positive(),
  sourceRevision: z.number().int().positive(),
  definition: datasetDefinitionSchema,
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  rowCount: z.number().int().nonnegative(),
  byteSize: z.number().int().positive(),
  publishedBy: z.string().min(1).max(255),
  createdAt: z.iso.datetime(),
});

export const datasetPublicationSchema = z.object({
  dataset: datasetSchema,
  version: datasetVersionSchema,
});

export const datasetListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export const datasetListResponseSchema = z.object({
  items: z.array(datasetSchema),
  nextCursor: z.string().optional(),
});

export type CreateDatasetRequest = z.infer<typeof createDatasetRequestSchema>;
export type UpdateDatasetDraftRequest = z.infer<typeof updateDatasetDraftRequestSchema>;
export type PublishDatasetRequest = z.infer<typeof publishDatasetRequestSchema>;
export type Dataset = z.infer<typeof datasetSchema>;
export type DatasetPublication = z.infer<typeof datasetPublicationSchema>;
export type DatasetListResponse = z.infer<typeof datasetListResponseSchema>;
