import type { RecordedStep, WorkflowDefinition, WorkflowStep } from "@autrilo/contracts";

export interface RecorderCompilationIssue {
  stepId: string;
  sequence: number;
  message: string;
}

export class RecorderCompilationError extends Error {
  constructor(readonly issues: RecorderCompilationIssue[]) {
    super("The recording contains steps that cannot be compiled yet");
    this.name = "RecorderCompilationError";
  }
}

export function compileRecordedSteps(steps: RecordedStep[]): WorkflowDefinition {
  const issues: RecorderCompilationIssue[] = [];
  const workflowSteps: WorkflowStep[] = [];

  for (const [index, step] of steps.entries()) {
    const id = workflowStepId(step.type, index);
    const context = {
      pageId: step.frame.pageId,
      ...(step.frame.isMainFrame ? {} : { frame: { name: step.frame.name, url: step.frame.url } }),
    };
    if (step.type === "goto") {
      workflowSteps.push({
        id,
        type: "goto",
        url: step.url,
        waitUntil: "domcontentloaded",
        context,
      });
      continue;
    }
    if (step.type === "waitForTimeout") {
      workflowSteps.push({
        id,
        type: "waitForTimeout",
        durationMs: Number(step.value ?? 1_000),
        context,
      });
      continue;
    }
    if (step.type === "waitForLoadState") {
      workflowSteps.push({
        id,
        type: "waitForLoadState",
        state: (step.value ?? "domcontentloaded") as "domcontentloaded" | "load" | "networkidle",
        context,
      });
      continue;
    }
    if (step.type === "waitForUrl") {
      workflowSteps.push({ id, type: "waitForUrl", url: step.value ?? step.url, context });
      continue;
    }
    if (!step.target) {
      issues.push(issue(step, "The step has no target locator"));
      continue;
    }
    const locator = step.target.primary;
    if (step.type === "click") {
      workflowSteps.push({ id, type: "click", locator, context });
      continue;
    }
    if (step.type === "hover") {
      workflowSteps.push({ id, type: "hover", locator, context });
      continue;
    }
    if (step.type === "press") {
      workflowSteps.push({ id, type: "press", locator, key: step.value ?? "Enter", context });
      continue;
    }
    if (step.type === "dragAndDrop") {
      if (!step.secondaryTarget) {
        issues.push(issue(step, "Drag and drop requires a destination target"));
        continue;
      }
      workflowSteps.push({
        id,
        type: "dragAndDrop",
        source: locator,
        target: step.secondaryTarget.primary,
        context,
      });
      continue;
    }
    if (step.type === "scroll") {
      const movement = parseScroll(step.value);
      workflowSteps.push({ id, type: "scroll", locator, ...movement, context });
      continue;
    }
    if (step.type === "uploadFile") {
      workflowSteps.push({
        id,
        type: "uploadFile",
        locator,
        files: parseFiles(step.value),
        context,
      });
      continue;
    }
    if (step.type === "download") {
      workflowSteps.push({ id, type: "download", locator, saveAs: "downloadedFile", context });
      continue;
    }
    if (step.type.startsWith("assert")) {
      if (!step.assertion) {
        issues.push(issue(step, "The assertion has no expectation"));
        continue;
      }
      if (step.assertion.kind === "visible") {
        workflowSteps.push({
          id,
          type: "assertVisible",
          locator,
          state: step.assertion.state,
          context,
        });
      } else {
        workflowSteps.push({
          id,
          type: step.assertion.kind === "value" ? "assertValue" : "assertText",
          locator,
          expected: step.assertion.expected,
          match: step.assertion.match,
          context,
        });
      }
      continue;
    }
    if (step.type === "fill") {
      workflowSteps.push({ id, type: "fill", locator, value: step.value ?? "", context });
      continue;
    }
    if (step.type === "selectOption") {
      if (!step.value) {
        issues.push(issue(step, "Selection steps require a non-empty value"));
        continue;
      }
      workflowSteps.push({ id, type: "selectOption", locator, value: step.value, context });
      continue;
    }
    issues.push(issue(step, `Unsupported recorded step type: ${step.type}`));
  }

  if (issues.length > 0) throw new RecorderCompilationError(issues);
  if (workflowSteps.length === 0) {
    throw new RecorderCompilationError([
      { stepId: "recording", sequence: 0, message: "The recording has no workflow steps" },
    ]);
  }
  return { schemaVersion: 1, steps: workflowSteps };
}

function parseScroll(value: string | null): { deltaX: number; deltaY: number } {
  try {
    const parsed = JSON.parse(value ?? "{}") as { deltaX?: unknown; deltaY?: unknown };
    return {
      deltaX: typeof parsed.deltaX === "number" ? Math.round(parsed.deltaX) : 0,
      deltaY: typeof parsed.deltaY === "number" ? Math.round(parsed.deltaY) : 0,
    };
  } catch {
    return { deltaX: 0, deltaY: 0 };
  }
}

function parseFiles(value: string | null): string[] {
  try {
    const parsed = JSON.parse(value ?? "[]") as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string") &&
      parsed.length
    ) {
      return parsed;
    }
  } catch {
    // The fallback below produces a compile error through workflow validation when empty.
  }
  return ["{{data.filePath}}"];
}

function issue(step: RecordedStep, message: string): RecorderCompilationIssue {
  return { stepId: step.id, sequence: step.sequence, message };
}

function workflowStepId(type: RecordedStep["type"], index: number): string {
  const normalized = type.replace(/[A-Z]/g, (value) => `-${value.toLowerCase()}`);
  return `${normalized}-${index + 1}`;
}
