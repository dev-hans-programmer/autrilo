import { z } from "zod";

import { identifierSchema } from "./control-plane.js";

export const recorderSessionStatusSchema = z.enum([
  "starting",
  "recording",
  "paused",
  "stopping",
  "stopped",
  "failed",
  "expired",
]);

export const recorderViewportSchema = z
  .object({
    width: z.number().int().min(320).max(3840),
    height: z.number().int().min(480).max(2160),
  })
  .strict();

export const createRecorderSessionRequestSchema = z
  .object({
    environmentId: identifierSchema.optional(),
    startUrl: z.url().optional(),
    viewport: recorderViewportSchema.default({ width: 1440, height: 900 }),
  })
  .strict();

export const navigateRecorderSessionRequestSchema = z.object({ url: z.url() }).strict();

export const recorderSessionSchema = z.object({
  id: identifierSchema,
  organizationId: identifierSchema,
  projectId: identifierSchema,
  applicationId: identifierSchema,
  environmentId: identifierSchema.nullable(),
  status: recorderSessionStatusSchema,
  browserMode: z.literal("local-window"),
  currentUrl: z.url().nullable(),
  viewport: recorderViewportSchema,
  stepCount: z.number().int().nonnegative(),
  createdBy: z.string().min(1).max(255),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  failure: z.string().nullable(),
});

export const recorderSessionListResponseSchema = z.object({
  items: z.array(recorderSessionSchema),
});

export const recorderEventTypeSchema = z.enum([
  "session.created",
  "browser.ready",
  "browser.navigated",
  "recording.paused",
  "recording.resumed",
  "session.stopping",
  "session.stopped",
  "session.expired",
  "session.failed",
]);

export const recorderEventSchema = z.object({
  sequence: z.number().int().positive(),
  sessionId: identifierSchema,
  type: recorderEventTypeSchema,
  timestamp: z.iso.datetime(),
  data: z.record(z.string(), z.unknown()).default({}),
});

export type RecorderSessionStatus = z.infer<typeof recorderSessionStatusSchema>;
export type RecorderViewport = z.infer<typeof recorderViewportSchema>;
export type CreateRecorderSessionRequest = z.infer<typeof createRecorderSessionRequestSchema>;
export type NavigateRecorderSessionRequest = z.infer<typeof navigateRecorderSessionRequestSchema>;
export type RecorderSession = z.infer<typeof recorderSessionSchema>;
export type RecorderSessionListResponse = z.infer<typeof recorderSessionListResponseSchema>;
export type RecorderEvent = z.infer<typeof recorderEventSchema>;
export type RecorderEventType = z.infer<typeof recorderEventTypeSchema>;
