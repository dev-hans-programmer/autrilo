import { z } from "zod";

const stepIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z][a-z0-9-]*$/, "Use lowercase letters, numbers and hyphens");
const templateValueSchema = z.string().min(1).max(10_000);
const fillValueSchema = z.string().max(10_000);
const timeoutSchema = z.number().int().min(100).max(120_000).optional();

export const executionContextSchema = z
  .object({
    pageId: z.string().min(1).max(80),
    frame: z
      .object({
        name: z.string().max(500),
        url: z.string().max(2_048),
      })
      .strict()
      .optional(),
  })
  .strict();

export const locatorSchema = z.discriminatedUnion("by", [
  z
    .object({
      by: z.literal("role"),
      role: z.string().min(1).max(80),
      name: z.string().min(1).max(500).optional(),
      exact: z.boolean().optional(),
    })
    .strict(),
  z.object({ by: z.literal("label"), value: z.string().min(1).max(500) }).strict(),
  z.object({ by: z.literal("placeholder"), value: z.string().min(1).max(500) }).strict(),
  z.object({ by: z.literal("text"), value: z.string().min(1).max(1_000) }).strict(),
  z.object({ by: z.literal("testId"), value: z.string().min(1).max(500) }).strict(),
  z.object({ by: z.literal("css"), value: z.string().min(1).max(2_000) }).strict(),
]);

const gotoStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("goto"),
    url: templateValueSchema,
    waitUntil: z.enum(["commit", "domcontentloaded", "load", "networkidle"]).optional(),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const clickStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("click"),
    locator: locatorSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const fillStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("fill"),
    locator: locatorSchema,
    // An empty value is intentional: it represents clearing the target input.
    value: fillValueSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const selectOptionStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("selectOption"),
    locator: locatorSchema,
    value: templateValueSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const waitForStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("waitFor"),
    locator: locatorSchema,
    state: z.enum(["attached", "detached", "visible", "hidden"]),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const assertTextStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("assertText"),
    locator: locatorSchema,
    expected: templateValueSchema,
    match: z.enum(["contains", "equals"]).optional(),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const assertVisibleStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("assertVisible"),
    locator: locatorSchema,
    state: z.enum(["visible", "hidden"]),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const assertValueStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("assertValue"),
    locator: locatorSchema,
    expected: templateValueSchema,
    match: z.enum(["contains", "equals"]).optional(),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const extractTextStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("extractText"),
    locator: locatorSchema,
    saveAs: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-zA-Z0-9]*$/, "Use a camelCase variable name"),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const screenshotStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("screenshot"),
    name: z.string().min(1).max(120),
    fullPage: z.boolean().optional(),
    context: executionContextSchema.optional(),
  })
  .strict();

const hoverStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("hover"),
    locator: locatorSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const pressStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("press"),
    locator: locatorSchema.optional(),
    key: templateValueSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const dragAndDropStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("dragAndDrop"),
    source: locatorSchema,
    target: locatorSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const scrollStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("scroll"),
    locator: locatorSchema.optional(),
    deltaX: z.number().int().min(-100_000).max(100_000).default(0),
    deltaY: z.number().int().min(-100_000).max(100_000),
    context: executionContextSchema.optional(),
  })
  .strict();

const uploadFileStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("uploadFile"),
    locator: locatorSchema,
    files: z.array(templateValueSchema).min(1).max(20),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const downloadStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("download"),
    locator: locatorSchema,
    saveAs: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-zA-Z0-9]*$/, "Use a camelCase variable name"),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const waitForTimeoutStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("waitForTimeout"),
    durationMs: z.number().int().min(1).max(120_000),
    context: executionContextSchema.optional(),
  })
  .strict();

const waitForLoadStateStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("waitForLoadState"),
    state: z.enum(["domcontentloaded", "load", "networkidle"]),
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

const waitForUrlStepSchema = z
  .object({
    id: stepIdSchema,
    type: z.literal("waitForUrl"),
    url: templateValueSchema,
    timeoutMs: timeoutSchema,
    context: executionContextSchema.optional(),
  })
  .strict();

export const workflowStepSchema = z.discriminatedUnion("type", [
  gotoStepSchema,
  clickStepSchema,
  fillStepSchema,
  selectOptionStepSchema,
  waitForStepSchema,
  assertTextStepSchema,
  assertVisibleStepSchema,
  assertValueStepSchema,
  extractTextStepSchema,
  screenshotStepSchema,
  hoverStepSchema,
  pressStepSchema,
  dragAndDropStepSchema,
  scrollStepSchema,
  uploadFileStepSchema,
  downloadStepSchema,
  waitForTimeoutStepSchema,
  waitForLoadStateStepSchema,
  waitForUrlStepSchema,
]);

export const workflowDefinitionSchema = z
  .object({
    schemaVersion: z.literal(1),
    steps: z.array(workflowStepSchema).min(1).max(500),
  })
  .strict();

export type Locator = z.infer<typeof locatorSchema>;
export type ExecutionContext = z.infer<typeof executionContextSchema>;
export type WorkflowStep = z.infer<typeof workflowStepSchema>;
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;
