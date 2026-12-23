import { describe, expect, it } from "vitest";

import {
  datasetDefinitionSchema,
  datasetSummary,
  validateDatasetDefinition,
} from "../src/index.js";

describe("dataset definition", () => {
  it("accepts consistent generic JSON rows and calculates metadata", () => {
    const definition = datasetDefinitionSchema.parse({
      schemaVersion: 1,
      rows: [
        { query: "playwright tutorial", locale: "en-IN", filters: ["recent"] },
        { query: "typescript tutorial", locale: "en-US", filters: [] },
      ],
    });

    expect(validateDatasetDefinition(definition, { forPublication: true })).toEqual([]);
    expect(datasetSummary(definition)).toMatchObject({ rowCount: 2 });
    expect(datasetSummary(definition).byteSize).toBeGreaterThan(20);
  });

  it("allows an empty draft but rejects empty publication", () => {
    const definition = datasetDefinitionSchema.parse({ schemaVersion: 1, rows: [] });

    expect(validateDatasetDefinition(definition)).toEqual([]);
    expect(validateDatasetDefinition(definition, { forPublication: true })).toEqual([
      expect.objectContaining({ code: "EMPTY_DATASET", path: "rows" }),
    ]);
  });

  it("reports inconsistent row fields", () => {
    const definition = datasetDefinitionSchema.parse({
      schemaVersion: 1,
      rows: [{ query: "one", locale: "en" }, { query: "two" }],
    });

    expect(validateDatasetDefinition(definition)).toEqual([
      expect.objectContaining({ code: "INCONSISTENT_FIELDS", path: "rows.1" }),
    ]);
  });

  it("rejects unsupported JSON values and invalid field names", () => {
    expect(() =>
      datasetDefinitionSchema.parse({
        schemaVersion: 1,
        rows: [{ "bad field": undefined }],
      }),
    ).toThrow();
  });

  it("rejects oversized and deeply nested inline values", () => {
    const oversized = datasetDefinitionSchema.parse({
      schemaVersion: 1,
      rows: [{ value: "x".repeat(1_000_000) }],
    });
    let nested: unknown = "value";
    for (let depth = 0; depth < 11; depth += 1) nested = [nested];
    const deeplyNested = datasetDefinitionSchema.parse({
      schemaVersion: 1,
      rows: [{ value: nested }],
    });

    expect(validateDatasetDefinition(oversized)[0]?.code).toBe("TOO_LARGE");
    expect(validateDatasetDefinition(deeplyNested)[0]?.code).toBe("NESTING_TOO_DEEP");
  });
});
