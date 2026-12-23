import type { DatasetDefinition, RecordedStep } from "@autrilo/contracts";
import { describe, expect, it } from "vitest";

import {
  addDatasetColumn,
  bindableRecordedValue,
  bindRecordedStep,
  collectDatasetBindings,
  datasetCellLabel,
  datasetColumns,
  readDatasetPath,
  validateDatasetBindings,
} from "../src/features/recorder/datasetBindings.js";

const baseStep: RecordedStep = {
  id: "step-1",
  sequence: 1,
  type: "fill",
  description: "Fill search",
  url: "https://example.test",
  value: "Playwright",
  target: null,
  assertion: null,
  frame: { pageId: "main", url: "https://example.test", name: "", isMainFrame: true },
  recordedAt: "2026-12-23T00:00:00.000Z",
};

describe("recorder dataset bindings", () => {
  it("binds captured values and discovers unique data references", () => {
    const fill = bindRecordedStep(baseStep, "query");
    const assertion = bindRecordedStep(
      {
        ...baseStep,
        id: "step-2",
        type: "assertText",
        value: null,
        assertion: { kind: "text", expected: "Playwright", match: "contains" },
      },
      "expected.title",
    );

    expect(fill.value).toBe("{{data.query}}");
    expect(assertion.assertion).toMatchObject({ expected: "{{data.expected.title}}" });
    expect(collectDatasetBindings([fill, assertion, fill])).toEqual(["expected.title", "query"]);
  });

  it("reports the exact rows that cannot resolve each binding", () => {
    const definition: DatasetDefinition = {
      schemaVersion: 1,
      rows: [
        { query: "one", expected: { title: "One" } },
        { query: "two", expected: {} },
      ],
    };

    expect(validateDatasetBindings(["query", "expected.title"], definition)).toEqual([
      { path: "expected.title", missingRows: [2] },
    ]);
    expect(validateDatasetBindings([], definition)).toEqual([]);
    expect(validateDatasetBindings(["query"], undefined)).toEqual([
      { path: "query", missingRows: [0] },
    ]);
    expect(validateDatasetBindings(["query"], { schemaVersion: 1, rows: [] })).toEqual([
      { path: "query", missingRows: [0] },
    ]);
  });

  it("adds a consistent column and seeds only the selected preview row", () => {
    expect(
      addDatasetColumn(
        { schemaVersion: 1, rows: [{ locale: "en" }, { locale: "fr" }] },
        "query",
        1,
        "Playwright",
      ),
    ).toEqual({
      schemaVersion: 1,
      rows: [
        { locale: "en", query: "" },
        { locale: "fr", query: "Playwright" },
      ],
    });
    expect(addDatasetColumn({ schemaVersion: 1, rows: [] }, "query", 0, "first value")).toEqual({
      schemaVersion: 1,
      rows: [{ query: "first value" }],
    });
    expect(
      addDatasetColumn(
        { schemaVersion: 1, rows: [{ query: "keep me" }] },
        "query",
        0,
        "replacement",
      ),
    ).toEqual({ schemaVersion: 1, rows: [{ query: "keep me" }] });
  });

  it("supports each bindable recorder field and leaves action-only steps unchanged", () => {
    const goto = { ...baseStep, type: "goto" as const, value: null };
    const select = { ...baseStep, type: "selectOption" as const };
    const valueAssertion: RecordedStep = {
      ...baseStep,
      type: "assertValue",
      value: null,
      assertion: { kind: "value", expected: "Playwright", match: "equals" },
    };
    const click = { ...baseStep, type: "click" as const, value: null };

    expect(bindRecordedStep(goto, "url").url).toBe("{{data.url}}");
    expect(bindRecordedStep(select, "choice").value).toBe("{{data.choice}}");
    expect(bindRecordedStep(valueAssertion, "expected").assertion).toMatchObject({
      expected: "{{data.expected}}",
    });
    expect(bindRecordedStep(click, "ignored")).toEqual(click);
    expect(bindableRecordedValue(undefined)).toBeNull();
    expect(bindableRecordedValue(goto)).toBe(goto.url);
    expect(bindableRecordedValue(select)).toBe(select.value);
    expect(bindableRecordedValue(valueAssertion)).toBe("Playwright");
    expect(bindableRecordedValue(click)).toBeNull();
  });

  it("builds columns and safe preview labels for JSON values", () => {
    const definition: DatasetDefinition = {
      schemaVersion: 1,
      rows: [
        { query: "one", metadata: { enabled: true } },
        { query: "two", locale: "en" },
      ],
    };

    expect(datasetColumns(undefined)).toEqual([]);
    expect(datasetColumns(definition)).toEqual(["locale", "metadata", "query"]);
    expect(datasetCellLabel(undefined)).toBe("—");
    expect(datasetCellLabel(null)).toBe("null");
    expect(datasetCellLabel(2)).toBe("2");
    expect(datasetCellLabel("")).toBe("Empty string");
    expect(datasetCellLabel("one")).toBe("one");
    expect(readDatasetPath(definition.rows[0]!, "metadata.enabled")).toBe(true);
    expect(readDatasetPath(definition.rows[0]!, "metadata.missing")).toBeUndefined();
    expect(readDatasetPath({ items: ["one"] }, "items.0")).toBeUndefined();
  });
});
