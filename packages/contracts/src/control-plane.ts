import { z } from "zod";

export const identifierSchema = z.uuid();
export const slugSchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens");
export const displayNameSchema = z.string().trim().min(2).max(200);

export const createOrganizationRequestSchema = z
  .object({
    slug: slugSchema,
    name: displayNameSchema,
  })
  .strict();

export const organizationSchema = z.object({
  id: identifierSchema,
  slug: slugSchema,
  name: displayNameSchema,
  createdAt: z.iso.datetime(),
});

export const organizationListResponseSchema = z.object({
  items: z.array(organizationSchema),
  nextCursor: z.string().optional(),
});

export const createProjectRequestSchema = createOrganizationRequestSchema;

export const projectSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  slug: slugSchema,
  name: displayNameSchema,
  createdAt: z.iso.datetime(),
});

export const projectListResponseSchema = z.object({
  items: z.array(projectSchema),
  nextCursor: z.string().optional(),
});

export const registerApplicationRequestSchema = z
  .object({
    slug: slugSchema,
    name: displayNameSchema,
    allowedDomains: z.array(z.url()).min(1).max(100),
    plugin: z
      .object({
        package: z.string().trim().min(1).max(255),
        version: z.string().trim().min(1).max(100),
      })
      .strict()
      .optional(),
  })
  .strict();

export const applicationSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  slug: slugSchema,
  name: displayNameSchema,
  draftRevision: z.number().int().positive(),
  currentVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});

export const applicationVersionSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  version: z.number().int().positive(),
  allowedDomains: z.array(z.url()),
  pluginPackage: z.string().nullable(),
  pluginVersion: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const applicationRegistrationSchema = z.object({
  application: applicationSchema,
  version: applicationVersionSchema,
});

const stringMapSchema = z.record(z.string(), z.string());

export const createEnvironmentRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    baseUrl: z.url(),
    variables: stringMapSchema.optional(),
    secretReferences: stringMapSchema.optional(),
  })
  .strict();

export const environmentSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  name: z.string(),
  baseUrl: z.url(),
  variables: stringMapSchema,
  secretReferences: stringMapSchema,
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const environmentListResponseSchema = z.object({
  items: z.array(environmentSchema),
  nextCursor: z.string().optional(),
});

export const applicationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
});

export const applicationListResponseSchema = z.object({
  items: z.array(applicationRegistrationSchema),
  nextCursor: z.string().optional(),
});

export type CreateOrganizationRequest = z.infer<typeof createOrganizationRequestSchema>;
export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;
export type RegisterApplicationRequest = z.infer<typeof registerApplicationRequestSchema>;
export type CreateEnvironmentRequest = z.infer<typeof createEnvironmentRequestSchema>;
export type Organization = z.infer<typeof organizationSchema>;
export type OrganizationListResponse = z.infer<typeof organizationListResponseSchema>;
export type Project = z.infer<typeof projectSchema>;
export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;
export type ApplicationRegistration = z.infer<typeof applicationRegistrationSchema>;
export type ApplicationListResponse = z.infer<typeof applicationListResponseSchema>;
export type Environment = z.infer<typeof environmentSchema>;
export type EnvironmentListResponse = z.infer<typeof environmentListResponseSchema>;
