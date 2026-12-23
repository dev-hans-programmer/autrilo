import type { DatasetDefinition, DatasetRow, JsonValue, RecordedStep } from "@autrilo/contracts";

const dataTokenPattern = /\{\{data\.([a-zA-Z0-9_.-]+)\}\}/g;
export const datasetFieldPattern = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;

export interface DatasetBindingIssue {
  path: string;
  missingRows: number[];
}

export function collectDatasetBindings(steps: RecordedStep[]): string[] {
  const bindings = new Set<string>();
  for (const step of steps) {
    const serialized = JSON.stringify(step);
    for (const match of serialized.matchAll(dataTokenPattern)) {
      if (match[1]) bindings.add(match[1]);
    }
  }
  return [...bindings].sort();
}

export function validateDatasetBindings(
  bindings: string[],
  definition: DatasetDefinition | undefined,
): DatasetBindingIssue[] {
  if (bindings.length === 0) return [];
  if (!definition || definition.rows.length === 0) {
    return bindings.map((path) => ({ path, missingRows: [0] }));
  }
  return bindings.flatMap((path) => {
    const missingRows = definition.rows.flatMap((row, index) =>
      readDatasetPath(row, path) === undefined || readDatasetPath(row, path) === null
        ? [index + 1]
        : [],
    );
    return missingRows.length > 0 ? [{ path, missingRows }] : [];
  });
}

export function bindRecordedStep(step: RecordedStep, path: string): RecordedStep {
  const token = `{{data.${path}}}`;
  if (step.type === "goto") return { ...step, url: token };
  if (step.type === "fill" || step.type === "selectOption") {
    return { ...step, value: token };
  }
  if (step.assertion?.kind === "text" || step.assertion?.kind === "value") {
    return { ...step, assertion: { ...step.assertion, expected: token } };
  }
  return step;
}

export function bindableRecordedValue(step: RecordedStep | undefined): string | null {
  if (!step) return null;
  if (step.type === "goto") return step.url;
  if (step.type === "fill" || step.type === "selectOption") return step.value;
  if (step.assertion?.kind === "text" || step.assertion?.kind === "value") {
    return step.assertion.expected;
  }
  return null;
}

export function addDatasetColumn(
  definition: DatasetDefinition,
  field: string,
  previewRowIndex: number,
  capturedValue: string,
): DatasetDefinition {
  const sourceRows = definition.rows.length > 0 ? definition.rows : [{}];
  return {
    schemaVersion: 1,
    rows: sourceRows.map((row, index) => ({
      ...row,
      [field]: row[field] ?? (index === previewRowIndex ? capturedValue : ""),
    })),
  };
}

export function datasetColumns(definition: DatasetDefinition | undefined): string[] {
  return [...new Set(definition?.rows.flatMap((row) => Object.keys(row)) ?? [])].sort();
}

export function datasetCellLabel(value: JsonValue | undefined): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return value || "Empty string";
  return JSON.stringify(value);
}

export function readDatasetPath(row: DatasetRow, path: string): JsonValue | undefined {
  return path.split(".").reduce<JsonValue | undefined>((current, segment) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return current[segment];
  }, row);
}
