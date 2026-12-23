import { describe, expect, it } from "vitest";

import { createStep, duplicateStep, moveStep, removeStep } from "./workflow-model.js";

describe("workflow editor model", () => {
  it("creates every supported step with editable defaults", () => {
    expect(createStep("goto", 0)).toMatchObject({ id: "goto-1", url: "/" });
    expect(createStep("assertText", 2)).toMatchObject({
      id: "assert-text-3",
      match: "contains",
    });
  });

  it("reorders, duplicates and protects the last step", () => {
    const definition = {
      schemaVersion: 1 as const,
      steps: [createStep("goto", 0), createStep("click", 1)],
    };
    expect(moveStep(definition, 1, 0).steps.map((step) => step.type)).toEqual(["click", "goto"]);
    expect(duplicateStep(definition, 0).steps).toHaveLength(3);
    expect(removeStep({ schemaVersion: 1, steps: [createStep("goto", 0)] }, 0).steps).toHaveLength(
      1,
    );
  });
});
