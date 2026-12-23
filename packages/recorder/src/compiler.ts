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
  const primaryPageId = steps[0]?.frame.pageId;

  for (const [index, step] of steps.entries()) {
    if (!step.frame.isMainFrame) {
      issues.push(issue(step, "Iframe steps require frame-aware workflow execution"));
      continue;
    }
    if (primaryPageId && step.frame.pageId !== primaryPageId) {
      issues.push(issue(step, "Multi-tab steps require page-aware workflow execution"));
      continue;
    }

    const id = workflowStepId(step.type, index);
    if (step.type === "goto") {
      workflowSteps.push({ id, type: "goto", url: step.url, waitUntil: "domcontentloaded" });
      continue;
    }
    if (!step.target) {
      issues.push(issue(step, "The step has no target locator"));
      continue;
    }
    const locator = step.target.primary;
    if (step.type === "click") {
      workflowSteps.push({ id, type: "click", locator });
      continue;
    }
    if (step.type === "assertText") {
      if (!step.assertion) {
        issues.push(issue(step, "The assertion has no expected text"));
        continue;
      }
      workflowSteps.push({
        id,
        type: "assertText",
        locator,
        expected: step.assertion.expected,
        match: step.assertion.match,
      });
      continue;
    }
    if (!step.value) {
      issues.push(issue(step, "Fill and selection steps require a non-empty value"));
      continue;
    }
    workflowSteps.push({ id, type: step.type, locator, value: step.value });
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
