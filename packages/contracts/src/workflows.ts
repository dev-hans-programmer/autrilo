import { workflowDefinitionSchema } from "@autrilo/workflow";
import { z } from "zod";

import { displayNameSchema, identifierSchema, slugSchema } from "./control-plane.js";

export const createWorkflowRequestSchema = z
  .object({
    slug: slugSchema,
    name: displayNameSchema,
    definition: workflowDefinitionSchema,
  })
  .strict();

export const updateWorkflowDraftRequestSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    name: displayNameSchema.optional(),
    definition: workflowDefinitionSchema,
  })
  .strict();

export const publishWorkflowRequestSchema = z
  .object({ expectedRevision: z.number().int().positive() })
  .strict();

export const workflowSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  slug: slugSchema,
  name: displayNameSchema,
  draftRevision: z.number().int().positive(),
  draftDefinition: workflowDefinitionSchema,
  currentVersion: z.number().int().positive().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});

export const workflowVersionSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  workflowId: identifierSchema,
  applicationVersion: z.number().int().positive(),
  version: z.number().int().positive(),
  sourceRevision: z.number().int().positive(),
  definition: workflowDefinitionSchema,
  publishedBy: z.string().min(1).max(255),
  createdAt: z.iso.datetime(),
});

export const workflowPublicationSchema = z.object({
  workflow: workflowSchema,
  version: workflowVersionSchema,
});

export const workflowListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export const workflowListResponseSchema = z.object({
  items: z.array(workflowSchema),
  nextCursor: z.string().optional(),
});

export type CreateWorkflowRequest = z.infer<typeof createWorkflowRequestSchema>;
export type UpdateWorkflowDraftRequest = z.infer<typeof updateWorkflowDraftRequestSchema>;
export type PublishWorkflowRequest = z.infer<typeof publishWorkflowRequestSchema>;
export type Workflow = z.infer<typeof workflowSchema>;
export type WorkflowPublication = z.infer<typeof workflowPublicationSchema>;
export type WorkflowListResponse = z.infer<typeof workflowListResponseSchema>;
