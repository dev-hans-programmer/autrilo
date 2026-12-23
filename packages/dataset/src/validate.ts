import type { DatasetDefinition, JsonValue } from "./schema.js";

const maximumBytes = 1_000_000;
const maximumNestingDepth = 10;

export interface DatasetValidationIssue {
  code: "EMPTY_DATASET" | "INCONSISTENT_FIELDS" | "TOO_LARGE" | "NESTING_TOO_DEEP";
  path: string;
  message: string;
}

export interface DatasetSummary {
  rowCount: number;
  byteSize: number;
}

export function validateDatasetDefinition(
  definition: DatasetDefinition,
  options: { forPublication?: boolean | undefined } = {},
): DatasetValidationIssue[] {
  const issues: DatasetValidationIssue[] = [];
  const byteSize = datasetSummary(definition).byteSize;
  if (byteSize > maximumBytes) {
    issues.push({
      code: "TOO_LARGE",
      path: "rows",
      message: `Inline JSON datasets must not exceed ${maximumBytes} bytes`,
    });
  }
  if (options.forPublication && definition.rows.length === 0) {
    issues.push({
      code: "EMPTY_DATASET",
      path: "rows",
      message: "A published dataset must contain at least one row",
    });
  }

  const expectedFields = definition.rows[0] ? sortedKeys(definition.rows[0]) : [];
  definition.rows.forEach((row, index) => {
    if (sortedKeys(row).join("\0") !== expectedFields.join("\0")) {
      issues.push({
        code: "INCONSISTENT_FIELDS",
        path: `rows.${index}`,
        message: "Every row must contain the same fields",
      });
    }
    if (Object.values(row).some((value) => nestingDepth(value) > maximumNestingDepth)) {
      issues.push({
        code: "NESTING_TOO_DEEP",
        path: `rows.${index}`,
        message: `Dataset values must not exceed ${maximumNestingDepth} nesting levels`,
      });
    }
  });
  return issues;
}

export function datasetSummary(definition: DatasetDefinition): DatasetSummary {
  return {
    rowCount: definition.rows.length,
    byteSize: new TextEncoder().encode(JSON.stringify(definition)).byteLength,
  };
}

function sortedKeys(value: Record<string, JsonValue>): string[] {
  return Object.keys(value).sort();
}

function nestingDepth(value: JsonValue): number {
  if (value === null || typeof value !== "object") return 0;
  const children = Array.isArray(value) ? value : Object.values(value);
  return children.length === 0 ? 1 : 1 + Math.max(...children.map(nestingDepth));
}
