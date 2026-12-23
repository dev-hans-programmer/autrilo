import type { DatasetRow } from "@autrilo/dataset";
import type {
  ExecutionContext,
  Locator,
  WorkflowDefinition,
  WorkflowStep,
} from "@autrilo/workflow";

export interface BrowserSession {
  useContext(context?: ExecutionContext): Promise<void>;
  goto(
    url: string,
    options: {
      waitUntil?: "commit" | "domcontentloaded" | "load" | "networkidle";
      timeoutMs?: number;
    },
  ): Promise<void>;
  click(locator: Locator, timeoutMs?: number): Promise<void>;
  fill(locator: Locator, value: string, timeoutMs?: number): Promise<void>;
  selectOption(locator: Locator, value: string, timeoutMs?: number): Promise<void>;
  hover(locator: Locator, timeoutMs?: number): Promise<void>;
  press(locator: Locator | undefined, key: string, timeoutMs?: number): Promise<void>;
  dragAndDrop(source: Locator, target: Locator, timeoutMs?: number): Promise<void>;
  scroll(locator: Locator | undefined, deltaX: number, deltaY: number): Promise<void>;
  uploadFile(locator: Locator, files: string[], timeoutMs?: number): Promise<void>;
  download(
    locator: Locator,
    timeoutMs?: number,
  ): Promise<{ filename: string; contentType: string; bytes: Uint8Array }>;
  waitForTimeout(durationMs: number): Promise<void>;
  waitForLoadState(
    state: "domcontentloaded" | "load" | "networkidle",
    timeoutMs?: number,
  ): Promise<void>;
  waitForUrl(url: string, timeoutMs?: number): Promise<void>;
  waitFor(
    locator: Locator,
    state: "attached" | "detached" | "visible" | "hidden",
    timeoutMs?: number,
  ): Promise<void>;
  textContent(locator: Locator, timeoutMs?: number): Promise<string>;
  inputValue(locator: Locator, timeoutMs?: number): Promise<string>;
  screenshot(options: { fullPage: boolean }): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface SecretProvider {
  resolve(reference: string, name: string): Promise<string>;
}

export interface ExecutionArtifactPayload {
  stepId: string;
  name: string;
  kind: "screenshot" | "download";
  contentType: string;
  bytes: Uint8Array;
}

export interface ExecutionStepResult {
  stepId: string;
  stepIndex: number;
  stepType: WorkflowStep["type"];
  status: "succeeded" | "failed";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  output: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface ExecutionResult {
  status: "succeeded" | "failed";
  outputs: Record<string, string>;
  steps: ExecutionStepResult[];
  artifacts: ExecutionArtifactPayload[];
  errorCode: string | null;
  errorMessage: string | null;
}

export interface ExecuteWorkflowInput {
  definition: WorkflowDefinition;
  baseUrl: string;
  allowedOrigins: string[];
  environment: Record<string, string>;
  secretReferences: Record<string, string>;
  data: DatasetRow;
  session: BrowserSession;
  secretProvider: SecretProvider;
  screenshotMode?: "off" | "failures" | "every-step";
}

export async function executeWorkflow(input: ExecuteWorkflowInput): Promise<ExecutionResult> {
  const outputs: Record<string, string> = {};
  const steps: ExecutionStepResult[] = [];
  const artifacts: ExecutionArtifactPayload[] = [];

  try {
    for (const [stepIndex, step] of input.definition.steps.entries()) {
      const started = Date.now();
      const startedAt = new Date(started).toISOString();
      try {
        const output = await executeStep(step, input, outputs, artifacts);
        const finished = Date.now();
        await captureStepEvidence(input, artifacts, step, stepIndex, "succeeded");
        steps.push({
          stepId: step.id,
          stepIndex,
          stepType: step.type,
          status: "succeeded",
          startedAt,
          finishedAt: new Date(finished).toISOString(),
          durationMs: Math.max(0, finished - started),
          output,
          errorCode: null,
          errorMessage: null,
        });
      } catch (error) {
        const failure = normalizeExecutionError(error);
        const finished = Date.now();
        await captureStepEvidence(input, artifacts, step, stepIndex, "failed");
        steps.push({
          stepId: step.id,
          stepIndex,
          stepType: step.type,
          status: "failed",
          startedAt,
          finishedAt: new Date(finished).toISOString(),
          durationMs: Math.max(0, finished - started),
          output: null,
          errorCode: failure.code,
          errorMessage: failure.message,
        });
        return {
          status: "failed",
          outputs,
          steps,
          artifacts,
          errorCode: failure.code,
          errorMessage: failure.message,
        };
      }
    }

    return {
      status: "succeeded",
      outputs,
      steps,
      artifacts,
      errorCode: null,
      errorMessage: null,
    };
  } finally {
    await input.session.close();
  }
}

async function captureStepEvidence(
  input: ExecuteWorkflowInput,
  artifacts: ExecutionArtifactPayload[],
  step: WorkflowStep,
  stepIndex: number,
  status: "succeeded" | "failed",
): Promise<void> {
  if (step.type === "screenshot") return;
  const mode = input.screenshotMode ?? "every-step";
  if (mode === "off" || (mode === "failures" && status !== "failed")) return;
  try {
    artifacts.push({
      stepId: step.id,
      name: `${String(stepIndex + 1).padStart(3, "0")}-${step.id}-${status}`,
      kind: "screenshot",
      contentType: "image/png",
      bytes: await screenshotWithRetry(input.session),
    });
  } catch {
    // Evidence capture is best-effort and must not change the step's execution result.
  }
}

async function screenshotWithRetry(session: BrowserSession): Promise<Uint8Array> {
  try {
    return await session.screenshot({ fullPage: false });
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return session.screenshot({ fullPage: false });
  }
}

async function executeStep(
  step: WorkflowStep,
  input: ExecuteWorkflowInput,
  outputs: Record<string, string>,
  artifacts: ExecutionArtifactPayload[],
): Promise<string | null> {
  const context: TemplateContext = { ...input, outputs };
  await input.session.useContext(step.context);
  switch (step.type) {
    case "goto": {
      const target = await resolveTemplate(step.url, context);
      const url = new URL(target, input.baseUrl);
      if (!input.allowedOrigins.includes(url.origin)) {
        throw new ExecutionFailure(
          "UNTRUSTED_ORIGIN",
          `Navigation to ${url.origin} is not allowed`,
        );
      }
      await input.session.goto(url.href, {
        ...(step.waitUntil ? { waitUntil: step.waitUntil } : {}),
        ...(step.timeoutMs ? { timeoutMs: step.timeoutMs } : {}),
      });
      return null;
    }
    case "click":
      await input.session.click(await resolveLocator(step.locator, context), step.timeoutMs);
      return null;
    case "fill":
      await input.session.fill(
        await resolveLocator(step.locator, context),
        await resolveTemplate(step.value, context),
        step.timeoutMs,
      );
      return null;
    case "selectOption":
      await input.session.selectOption(
        await resolveLocator(step.locator, context),
        await resolveTemplate(step.value, context),
        step.timeoutMs,
      );
      return null;
    case "hover":
      await input.session.hover(await resolveLocator(step.locator, context), step.timeoutMs);
      return null;
    case "press":
      await input.session.press(
        step.locator ? await resolveLocator(step.locator, context) : undefined,
        await resolveTemplate(step.key, context),
        step.timeoutMs,
      );
      return null;
    case "dragAndDrop":
      await input.session.dragAndDrop(
        await resolveLocator(step.source, context),
        await resolveLocator(step.target, context),
        step.timeoutMs,
      );
      return null;
    case "scroll":
      await input.session.scroll(
        step.locator ? await resolveLocator(step.locator, context) : undefined,
        step.deltaX,
        step.deltaY,
      );
      return null;
    case "uploadFile":
      await input.session.uploadFile(
        await resolveLocator(step.locator, context),
        await Promise.all(step.files.map((file) => resolveTemplate(file, context))),
        step.timeoutMs,
      );
      return null;
    case "download": {
      const downloaded = await input.session.download(
        await resolveLocator(step.locator, context),
        step.timeoutMs,
      );
      artifacts.push({
        stepId: step.id,
        name: downloaded.filename.slice(0, 120),
        kind: "download",
        contentType: downloaded.contentType,
        bytes: downloaded.bytes,
      });
      outputs[step.saveAs] = downloaded.filename;
      return downloaded.filename;
    }
    case "waitForTimeout":
      await input.session.waitForTimeout(step.durationMs);
      return null;
    case "waitForLoadState":
      await input.session.waitForLoadState(step.state, step.timeoutMs);
      return null;
    case "waitForUrl":
      await input.session.waitForUrl(await resolveTemplate(step.url, context), step.timeoutMs);
      return null;
    case "waitFor":
      await input.session.waitFor(
        await resolveLocator(step.locator, context),
        step.state,
        step.timeoutMs,
      );
      return null;
    case "assertText": {
      const actual = await input.session.textContent(
        await resolveLocator(step.locator, context),
        step.timeoutMs,
      );
      const expected = await resolveTemplate(step.expected, context);
      const matches = step.match === "equals" ? actual === expected : actual.includes(expected);
      if (!matches) {
        throw new ExecutionFailure("ASSERTION_FAILED", "Text assertion did not match");
      }
      return null;
    }
    case "assertVisible":
      await input.session.waitFor(
        await resolveLocator(step.locator, context),
        step.state,
        step.timeoutMs,
      );
      return null;
    case "assertValue": {
      const actual = await input.session.inputValue(
        await resolveLocator(step.locator, context),
        step.timeoutMs,
      );
      const expected = await resolveTemplate(step.expected, context);
      const matches = step.match === "equals" ? actual === expected : actual.includes(expected);
      if (!matches) throw new ExecutionFailure("ASSERTION_FAILED", "Value assertion did not match");
      return null;
    }
    case "extractText": {
      const value = await input.session.textContent(
        await resolveLocator(step.locator, context),
        step.timeoutMs,
      );
      if (value.length > 10_000) {
        throw new ExecutionFailure("OUTPUT_TOO_LARGE", "Extracted text exceeds 10000 characters");
      }
      outputs[step.saveAs] = value;
      return value;
    }
    case "screenshot":
      artifacts.push({
        stepId: step.id,
        name: step.name,
        kind: "screenshot",
        contentType: "image/png",
        bytes: await input.session.screenshot({ fullPage: step.fullPage ?? false }),
      });
      return null;
  }
}

interface TemplateContext {
  data: DatasetRow;
  environment: Record<string, string>;
  outputs: Record<string, string>;
  secretReferences: Record<string, string>;
  secretProvider: SecretProvider;
}

async function resolveTemplate(value: string, context: TemplateContext): Promise<string> {
  const matches = [...value.matchAll(/\{\{(data|env|output|secret)\.([a-zA-Z0-9_.-]+)\}\}/g)];
  let resolved = value;
  for (const match of matches) {
    const [token, namespace, key] = match;
    if (!namespace || !key) continue;
    const replacement = await resolveToken(namespace, key, context);
    resolved = resolved.replaceAll(token, replacement);
  }
  if (resolved.includes("{{")) {
    throw new ExecutionFailure("UNRESOLVED_TEMPLATE", "Template contains an unsupported token");
  }
  return resolved;
}

async function resolveToken(
  namespace: string,
  key: string,
  context: TemplateContext,
): Promise<string> {
  if (namespace === "secret") {
    const reference = context.secretReferences[key];
    if (!reference)
      throw new ExecutionFailure("MISSING_SECRET", `Secret reference '${key}' is missing`);
    return context.secretProvider.resolve(reference, key);
  }
  const source =
    namespace === "data"
      ? context.data
      : namespace === "env"
        ? context.environment
        : context.outputs;
  const value = readPath(source, key);
  if (value === undefined || value === null) {
    throw new ExecutionFailure(
      "MISSING_TEMPLATE_VALUE",
      `Template value '${namespace}.${key}' is missing`,
    );
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

function readPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[segment];
  }, source);
}

async function resolveLocator(locator: Locator, context: TemplateContext): Promise<Locator> {
  switch (locator.by) {
    case "role":
      return {
        ...locator,
        ...(locator.name ? { name: await resolveTemplate(locator.name, context) } : {}),
      };
    case "label":
    case "placeholder":
    case "text":
    case "testId":
      return { ...locator, value: await resolveTemplate(locator.value, context) };
    case "css":
      return locator;
  }
}

class ExecutionFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ExecutionFailure";
  }
}

function normalizeExecutionError(error: unknown): { code: string; message: string } {
  if (error instanceof ExecutionFailure) return error;
  return { code: "BROWSER_ERROR", message: "Browser action failed" };
}
