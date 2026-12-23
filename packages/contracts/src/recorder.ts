import { z } from "zod";
import { locatorSchema, workflowDefinitionSchema } from "@autrilo/workflow";

import { displayNameSchema, identifierSchema, slugSchema } from "./control-plane.js";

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
  browserMode: z.enum(["local-window", "embedded-stream"]),
  currentUrl: z.url().nullable(),
  viewport: recorderViewportSchema,
  stepCount: z.number().int().nonnegative(),
  stepRevision: z.number().int().nonnegative(),
  committedWorkflowId: identifierSchema.nullable(),
  createdBy: z.string().min(1).max(255),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  failure: z.string().nullable(),
});

export const recorderLiveInputSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("pointer"),
      action: z.enum(["move", "down", "up", "wheel"]),
      x: z.number().finite().min(0).max(3840),
      y: z.number().finite().min(0).max(2160),
      button: z.enum(["none", "left", "middle", "right", "back", "forward"]).default("none"),
      buttons: z.number().int().min(0).max(31).default(0),
      clickCount: z.number().int().min(0).max(3).default(0),
      deltaX: z.number().finite().min(-10_000).max(10_000).default(0),
      deltaY: z.number().finite().min(-10_000).max(10_000).default(0),
      modifiers: z.number().int().min(0).max(15).default(0),
    })
    .strict(),
  z
    .object({
      type: z.literal("key"),
      action: z.enum(["down", "up"]),
      key: z.string().min(1).max(100),
      code: z.string().max(100).default(""),
      text: z.string().max(100).default(""),
      modifiers: z.number().int().min(0).max(15).default(0),
      autoRepeat: z.boolean().default(false),
    })
    .strict(),
  z.object({ type: z.literal("text"), text: z.string().min(1).max(1_000) }).strict(),
  z.object({ type: z.literal("browser"), action: z.enum(["back", "forward", "reload"]) }).strict(),
  z.object({ type: z.literal("inspector"), active: z.boolean() }).strict(),
]);

export const recorderLiveServerMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("ready"),
      viewport: recorderViewportSchema,
      currentUrl: z.string().max(2048),
    })
    .strict(),
  z
    .object({
      type: z.literal("element"),
      target: z.lazy(() => recordedTargetSchema),
      frame: z.lazy(() => recordedFrameSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("frame"),
      sequence: z.number().int().positive(),
      mimeType: z.literal("image/jpeg"),
      data: z.string().min(1),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      timestamp: z.number().finite().nonnegative(),
    })
    .strict(),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() }).strict(),
]);

export const recorderSessionListResponseSchema = z.object({
  items: z.array(recorderSessionSchema),
});

export const recordedFrameSchema = z.object({
  pageId: z.string().min(1).max(80),
  url: z.string().max(2048),
  name: z.string().max(500),
  isMainFrame: z.boolean(),
});

export const recordedElementFingerprintSchema = z.object({
  tag: z.string().min(1).max(80),
  role: z.string().max(80).nullable(),
  accessibleName: z.string().max(500).nullable(),
  text: z.string().max(1_000).nullable(),
  attributes: z.record(z.string(), z.string()),
  cssPath: z.string().min(1).max(2_000),
  sensitive: z.boolean(),
});

export const locatorCandidateSchema = z.object({
  locator: locatorSchema,
  score: z.number().int().min(0).max(100),
  unique: z.boolean(),
  source: z.enum(["testId", "role", "label", "placeholder", "text", "id", "css"]),
  reason: z.string().min(1).max(500),
});

export const recordedTargetSchema = z.object({
  primary: locatorSchema,
  candidates: z.array(locatorCandidateSchema).min(1).max(10),
  confidence: z.enum(["high", "medium", "low"]),
  fingerprint: recordedElementFingerprintSchema,
});

export const recordedAssertionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("text"),
      expected: z.string().min(1).max(10_000),
      match: z.enum(["contains", "equals"]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("visible"),
      state: z.enum(["visible", "hidden"]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("value"),
      expected: z.string().min(1).max(10_000),
      match: z.enum(["contains", "equals"]),
    })
    .strict(),
]);

export const recordedStepSchema = z.object({
  id: identifierSchema,
  sequence: z.number().int().positive(),
  type: z.enum([
    "goto",
    "click",
    "fill",
    "selectOption",
    "assertText",
    "assertVisible",
    "assertValue",
    "hover",
    "press",
    "dragAndDrop",
    "scroll",
    "uploadFile",
    "download",
    "waitForTimeout",
    "waitForLoadState",
    "waitForUrl",
  ]),
  description: z.string().min(1).max(500),
  url: z.string().max(2048),
  value: z.string().max(10_000).nullable(),
  target: recordedTargetSchema.nullable(),
  secondaryTarget: recordedTargetSchema.nullable().optional(),
  assertion: recordedAssertionSchema.nullable(),
  frame: recordedFrameSchema,
  recordedAt: z.iso.datetime(),
});

export const recordedStepListResponseSchema = z.object({
  items: z.array(recordedStepSchema),
  revision: z.number().int().nonnegative(),
});

export const updateRecordedStepsRequestSchema = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    steps: z.array(recordedStepSchema).min(1).max(500),
  })
  .strict();

export const commitRecorderWorkflowRequestSchema = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    name: displayNameSchema,
    slug: slugSchema,
  })
  .strict();

export const previewRecorderWorkflowRequestSchema = z
  .object({ expectedRevision: z.number().int().nonnegative() })
  .strict();

export const recorderWorkflowPreviewSchema = z.object({
  definition: workflowDefinitionSchema,
  summary: z.object({
    stepCount: z.number().int().nonnegative(),
    assertionCount: z.number().int().nonnegative(),
    pageCount: z.number().int().positive(),
    frameCount: z.number().int().nonnegative(),
  }),
});

export const recorderEventTypeSchema = z.enum([
  "session.created",
  "browser.ready",
  "browser.navigated",
  "action.recorded",
  "action.updated",
  "auth.state.captured",
  "draft.updated",
  "assertion.picker.started",
  "assertion.picker.cancelled",
  "workflow.committed",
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
  step: recordedStepSchema.optional(),
});

export const persistedRecorderStateSchema = z.object({
  session: recorderSessionSchema,
  allowedOrigins: z.array(z.url()).min(1),
  events: z.array(recorderEventSchema),
  steps: z.array(recordedStepSchema),
  activeFrame: recordedFrameSchema,
  persistedAt: z.iso.datetime(),
});

export type RecorderSessionStatus = z.infer<typeof recorderSessionStatusSchema>;
export type RecorderViewport = z.infer<typeof recorderViewportSchema>;
export type CreateRecorderSessionRequest = z.infer<typeof createRecorderSessionRequestSchema>;
export type NavigateRecorderSessionRequest = z.infer<typeof navigateRecorderSessionRequestSchema>;
export type RecorderSession = z.infer<typeof recorderSessionSchema>;
export type RecorderLiveInput = z.infer<typeof recorderLiveInputSchema>;
export type RecorderLiveServerMessage = z.infer<typeof recorderLiveServerMessageSchema>;
export type RecorderSessionListResponse = z.infer<typeof recorderSessionListResponseSchema>;
export type RecorderEvent = z.infer<typeof recorderEventSchema>;
export type RecorderEventType = z.infer<typeof recorderEventTypeSchema>;
export type PersistedRecorderState = z.infer<typeof persistedRecorderStateSchema>;
export type RecordedFrame = z.infer<typeof recordedFrameSchema>;
export type RecordedElementFingerprint = z.infer<typeof recordedElementFingerprintSchema>;
export type LocatorCandidate = z.infer<typeof locatorCandidateSchema>;
export type RecordedTarget = z.infer<typeof recordedTargetSchema>;
export type RecordedAssertion = z.infer<typeof recordedAssertionSchema>;
export type RecordedStep = z.infer<typeof recordedStepSchema>;
export type RecordedStepListResponse = z.infer<typeof recordedStepListResponseSchema>;
export type UpdateRecordedStepsRequest = z.infer<typeof updateRecordedStepsRequestSchema>;
export type CommitRecorderWorkflowRequest = z.infer<typeof commitRecorderWorkflowRequestSchema>;
export type PreviewRecorderWorkflowRequest = z.infer<typeof previewRecorderWorkflowRequestSchema>;
export type RecorderWorkflowPreview = z.infer<typeof recorderWorkflowPreviewSchema>;
