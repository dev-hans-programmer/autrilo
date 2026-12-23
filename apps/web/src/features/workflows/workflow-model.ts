import type { Locator, WorkflowDefinition, WorkflowStep } from "@flits/contracts";

export const stepTypes: WorkflowStep["type"][] = [
  "goto",
  "click",
  "fill",
  "selectOption",
  "waitFor",
  "assertText",
  "assertVisible",
  "assertValue",
  "extractText",
  "screenshot",
];

export const locatorTypes: Locator["by"][] = [
  "role",
  "label",
  "placeholder",
  "text",
  "testId",
  "css",
];

export const stepLabels: Record<WorkflowStep["type"], string> = {
  goto: "Navigate",
  click: "Click",
  fill: "Fill input",
  selectOption: "Select option",
  waitFor: "Wait for element",
  assertText: "Assert text",
  assertVisible: "Assert visibility",
  assertValue: "Assert input value",
  extractText: "Extract text",
  screenshot: "Screenshot",
};

export function createStep(type: WorkflowStep["type"], index: number): WorkflowStep {
  const id = `${type.replace(/[A-Z]/g, (value) => `-${value.toLowerCase()}`)}-${index + 1}`;
  const locator: Locator = { by: "css", value: "" };
  switch (type) {
    case "goto":
      return { id, type, url: "/", waitUntil: "domcontentloaded", timeoutMs: 30_000 };
    case "click":
      return { id, type, locator, timeoutMs: 30_000 };
    case "fill":
      return { id, type, locator, value: "", timeoutMs: 30_000 };
    case "selectOption":
      return { id, type, locator, value: "", timeoutMs: 30_000 };
    case "waitFor":
      return { id, type, locator, state: "visible", timeoutMs: 30_000 };
    case "assertText":
      return { id, type, locator, expected: "", match: "contains", timeoutMs: 30_000 };
    case "assertVisible":
      return { id, type, locator, state: "visible", timeoutMs: 30_000 };
    case "assertValue":
      return { id, type, locator, expected: "", match: "contains", timeoutMs: 30_000 };
    case "extractText":
      return { id, type, locator, saveAs: "extractedText", timeoutMs: 30_000 };
    case "screenshot":
      return { id, type, name: "evidence", fullPage: false };
  }
}

export function moveStep(definition: WorkflowDefinition, from: number, to: number) {
  if (to < 0 || to >= definition.steps.length || from === to) return definition;
  const steps = [...definition.steps];
  const [step] = steps.splice(from, 1);
  if (!step) return definition;
  steps.splice(to, 0, step);
  return { ...definition, steps };
}

export function duplicateStep(definition: WorkflowDefinition, index: number) {
  const source = definition.steps[index];
  if (!source) return definition;
  const copy = structuredClone(source);
  copy.id = uniqueStepId(`${source.id}-copy`, definition);
  const steps = [...definition.steps];
  steps.splice(index + 1, 0, copy);
  return { ...definition, steps };
}

export function removeStep(definition: WorkflowDefinition, index: number) {
  if (definition.steps.length === 1) return definition;
  return { ...definition, steps: definition.steps.filter((_, itemIndex) => itemIndex !== index) };
}

export function replaceStep(
  definition: WorkflowDefinition,
  index: number,
  step: WorkflowStep,
): WorkflowDefinition {
  return {
    ...definition,
    steps: definition.steps.map((current, itemIndex) => (itemIndex === index ? step : current)),
  };
}

export function stepSummary(step: WorkflowStep) {
  switch (step.type) {
    case "goto":
      return step.url;
    case "fill":
    case "selectOption":
      return `${locatorSummary(step.locator)} ← ${step.value || "empty value"}`;
    case "click":
    case "waitFor":
      return locatorSummary(step.locator);
    case "assertText":
    case "assertValue":
      return `${locatorSummary(step.locator)} ${step.match ?? "contains"} “${step.expected}”`;
    case "assertVisible":
      return `${locatorSummary(step.locator)} is ${step.state}`;
    case "extractText":
      return `${locatorSummary(step.locator)} → ${step.saveAs}`;
    case "screenshot":
      return `${step.name}${step.fullPage ? " · full page" : ""}`;
  }
}

export function locatorSummary(locator: Locator) {
  if (locator.by === "role") return `${locator.role}${locator.name ? ` · ${locator.name}` : ""}`;
  return locator.value || `Configure ${locator.by} locator`;
}

export function stepHasLocator(
  step: WorkflowStep,
): step is Exclude<WorkflowStep, { type: "goto" | "screenshot" }> {
  return "locator" in step;
}

function uniqueStepId(base: string, definition: WorkflowDefinition) {
  let candidate = base.slice(0, 80);
  let suffix = 2;
  while (definition.steps.some((step) => step.id === candidate)) {
    candidate = `${base.slice(0, 76)}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}
