import { z } from "zod";

export const errorCodeSchema = z.enum(["VALIDATION_ERROR", "RESOURCE_NOT_FOUND", "INTERNAL_ERROR"]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string().optional(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
