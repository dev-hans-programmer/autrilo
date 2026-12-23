import { z } from "zod";

export const serviceNameSchema = z.enum(["api", "worker"]);
export type ServiceName = z.infer<typeof serviceNameSchema>;

export const healthStatusSchema = z.enum(["ok", "degraded"]);
export type HealthStatus = z.infer<typeof healthStatusSchema>;

export const healthResponseSchema = z.object({
  status: healthStatusSchema,
  service: serviceNameSchema,
  version: z.string().min(1),
  timestamp: z.iso.datetime(),
  requestId: z.string().min(1).optional(),
  checks: z.record(z.string(), z.enum(["ok", "not_configured", "unavailable"])).optional(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
