import { z } from "zod";

export const organizationRoleSchema = z.enum(["owner", "admin", "member", "auditor"]);
export const projectRoleSchema = z.enum(["admin", "editor", "runner", "viewer"]);

export const publicUserSchema = z.object({
  id: z.uuid(),
  email: z.email().max(320),
  name: z.string().min(1).max(200),
  status: z.enum(["active", "disabled"]),
  emailVerifiedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

const passwordSchema = z
  .string()
  .min(12)
  .max(200)
  .refine((value) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value), {
    message: "Password must contain upper-case, lower-case and numeric characters",
  });

const slugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .min(2)
  .max(80);

const registrationIdentitySchema = z.object({
  email: z.email().max(320),
  password: passwordSchema,
  name: z.string().trim().min(1).max(200),
});

export const registerRequestSchema = z.union([
  registrationIdentitySchema.extend({
    organizationName: z.string().trim().min(1).max(200),
    organizationSlug: slugSchema,
    projectName: z.string().trim().min(1).max(200),
    projectSlug: slugSchema,
  }),
  registrationIdentitySchema.extend({ invitationToken: z.string().min(32).max(500) }),
]);

export const loginRequestSchema = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(200),
});

export const authResponseSchema = z.object({
  user: publicUserSchema,
  expiresAt: z.string().datetime(),
});

export const sessionResponseSchema = authResponseSchema.extend({
  organizations: z.array(
    z.object({
      id: z.uuid(),
      slug: z.string(),
      name: z.string(),
      createdAt: z.string().datetime(),
      role: organizationRoleSchema,
    }),
  ),
});

export const memberSchema = z.object({
  userId: z.uuid(),
  email: z.email(),
  name: z.string(),
  organizationRole: organizationRoleSchema,
  projectRoles: z.array(z.object({ projectId: z.uuid(), role: projectRoleSchema })),
});

export const invitationProjectRoleSchema = z.object({
  projectId: z.uuid(),
  role: projectRoleSchema,
});

export const createInvitationRequestSchema = z.object({
  email: z.email().max(320),
  organizationRole: organizationRoleSchema.default("member"),
  projectRoles: z.array(invitationProjectRoleSchema).max(100).default([]),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export const invitationMetadataSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  email: z.email(),
  organizationRole: organizationRoleSchema,
  projectRoles: z.array(invitationProjectRoleSchema),
  expiresAt: z.string().datetime(),
  acceptedAt: z.string().datetime().nullable(),
  acceptedBy: z.uuid().nullable(),
  revokedAt: z.string().datetime().nullable(),
  createdBy: z.uuid(),
  createdAt: z.string().datetime(),
});

export const invitationPreviewSchema = z.object({
  organizationId: z.uuid(),
  organizationName: z.string(),
  email: z.email(),
  organizationRole: organizationRoleSchema,
  projectRoles: z.array(invitationProjectRoleSchema.extend({ projectName: z.string() })),
  expiresAt: z.string().datetime(),
  status: z.enum(["pending", "accepted", "revoked", "expired"]),
});

export const invitationCreatedSchema = z.object({
  invitation: invitationMetadataSchema,
  token: z.string(),
});

export const updateOrganizationRoleSchema = z.object({ role: organizationRoleSchema });
export const updateProjectRoleSchema = z.object({ role: projectRoleSchema });

export const putSecretRequestSchema = z.object({
  id: z.uuid().optional(),
  name: z
    .string()
    .trim()
    .regex(/^[A-Za-z][A-Za-z0-9_.-]*$/)
    .min(1)
    .max(120),
  value: z.string().min(1).max(64_000),
});

export const vaultSecretMetadataSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  keyVersion: z.number().int().positive(),
  createdBy: z.uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
  reference: z.string().startsWith("vault://"),
});

export const retentionPolicyRequestSchema = z.object({
  runDays: z.number().int().min(1).max(3_650),
  artifactDays: z.number().int().min(1).max(3_650),
  auditDays: z.number().int().min(90).max(3_650),
});

export const retentionPolicySchema = retentionPolicyRequestSchema.extend({
  organizationId: z.uuid(),
  projectId: z.uuid(),
  updatedBy: z.uuid(),
  updatedAt: z.string().datetime(),
});

export const auditEventSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  actorId: z.string().nullable(),
  action: z.string(),
  outcome: z.enum(["success", "failure"]),
  resourceType: z.string(),
  resourceId: z.uuid().nullable(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type Member = z.infer<typeof memberSchema>;
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;
export type InvitationMetadata = z.infer<typeof invitationMetadataSchema>;
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;
export type VaultSecretMetadata = z.infer<typeof vaultSecretMetadataSchema>;
export type RetentionPolicy = z.infer<typeof retentionPolicySchema>;
export type SecurityAuditEvent = z.infer<typeof auditEventSchema>;
