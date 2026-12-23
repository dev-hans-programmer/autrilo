import type { RecordedStep, WorkflowDefinition, WorkflowStep } from "@flits/contracts";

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
    if (!step.target) {
      issues.push(issue(step, "The step has no target locator"));
      continue;
    }
    const locator = step.target.primary;
    if (step.type === "click") {
      workflowSteps.push({ id, type: "click", locator, context });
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
    if (!step.value) {
      issues.push(issue(step, "Fill and selection steps require a non-empty value"));
      continue;
    }
    if (step.type !== "fill" && step.type !== "selectOption") {
      issues.push(issue(step, `Unsupported recorded step type: ${step.type}`));
      continue;
    }
    workflowSteps.push({ id, type: step.type, locator, value: step.value, context });
  }

  if (issues.length > 0) throw new RecorderCompilationError(issues);
  if (workflowSteps.length === 0) {
    throw new RecorderCompilationError([
      { stepId: "recording", sequence: 0, message: "The recording has no workflow steps" },
    ]);
  }
  return { schemaVersion: 1, steps: workflowSteps };
}

function issue(step: RecordedStep, message: string): RecorderCompilationIssue {
  return { stepId: step.id, sequence: step.sequence, message };
}

function workflowStepId(type: RecordedStep["type"], index: number): string {
  const normalized = type.replace(/[A-Z]/g, (value) => `-${value.toLowerCase()}`);
  return `${normalized}-${index + 1}`;
}
