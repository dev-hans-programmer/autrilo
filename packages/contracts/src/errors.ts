import { z } from "zod";

export const errorCodeSchema = z.enum([
  "AUTHENTICATION_ERROR",
  "AUTHORIZATION_ERROR",
  "RATE_LIMITED",
  "VALIDATION_ERROR",
  "RESOURCE_NOT_FOUND",
  "CONFLICT",
  "INTERNAL_ERROR",
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
