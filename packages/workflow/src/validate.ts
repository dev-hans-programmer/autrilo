import type { WorkflowDefinition } from "./schema.js";

export interface WorkflowValidationIssue {
  code: "DUPLICATE_STEP_ID" | "DUPLICATE_OUTPUT" | "UNSAFE_URL" | "UNTRUSTED_ORIGIN";
  path: string;
  message: string;
}

export function validateWorkflowDefinition(
  definition: WorkflowDefinition,
  options: { allowedOrigins?: string[] | undefined } = {},
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  const stepIds = new Set<string>();
  const outputs = new Set<string>();

  definition.steps.forEach((step, index) => {
    if (stepIds.has(step.id)) {
      issues.push({
        code: "DUPLICATE_STEP_ID",
        path: `steps.${index}.id`,
        message: `Step id '${step.id}' is already used`,
      });
    }
    stepIds.add(step.id);

    if (step.type === "extractText") {
      if (outputs.has(step.saveAs)) {
        issues.push({
          code: "DUPLICATE_OUTPUT",
          path: `steps.${index}.saveAs`,
          message: `Output '${step.saveAs}' is already defined`,
        });
      }
      outputs.add(step.saveAs);
    }

    if (step.type === "goto" && !isSafeNavigationTarget(step.url)) {
      issues.push({
        code: "UNSAFE_URL",
        path: `steps.${index}.url`,
        message: "Navigation must use HTTP(S), a root-relative path or a template",
      });
    } else if (step.type === "goto" && !isAllowedOrigin(step.url, options.allowedOrigins)) {
      issues.push({
        code: "UNTRUSTED_ORIGIN",
        path: `steps.${index}.url`,
        message: "Navigation origin is not registered for this application version",
      });
    }
  });

  return issues;
}

function isAllowedOrigin(value: string, allowedOrigins?: string[]): boolean {
  if (!allowedOrigins || value.startsWith("{{") || value.startsWith("/")) return true;
  try {
    return allowedOrigins.includes(new URL(value).origin);
  } catch {
    return true;
  }
}

function isSafeNavigationTarget(value: string): boolean {
  if (value.startsWith("{{") || value.startsWith("/")) return true;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
