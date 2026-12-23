import { describe, expect, it } from "vitest";

import { validateWorkflowDefinition, workflowDefinitionSchema } from "../src/index.js";

describe("workflow definition", () => {
  it("accepts a generic login and extraction flow", () => {
    const definition = workflowDefinitionSchema.parse({
      schemaVersion: 1,
      steps: [
        { id: "open-login", type: "goto", url: "/login" },
        {
          id: "enter-email",
          type: "fill",
          locator: { by: "label", value: "Email" },
          value: "{{data.email}}",
        },
        {
          id: "enter-password",
          type: "fill",
          locator: { by: "label", value: "Password" },
          value: "{{secret.password}}",
        },
        {
          id: "submit",
          type: "click",
          locator: { by: "role", role: "button", name: "Sign in" },
        },
        {
          id: "read-heading",
          type: "extractText",
          locator: { by: "role", role: "heading" },
          saveAs: "pageHeading",
        },
      ],
    });

    expect(validateWorkflowDefinition(definition)).toEqual([]);
  });

  it("accepts an empty fill value as an explicit input clear", () => {
    const definition = workflowDefinitionSchema.parse({
      schemaVersion: 1,
      steps: [
        {
          id: "clear-search",
          type: "fill",
          locator: { by: "placeholder", value: "Search" },
          value: "",
        },
      ],
    });

    expect(definition.steps[0]).toMatchObject({ type: "fill", value: "" });
  });

  it("reports semantic problems with stable paths", () => {
    const definition = workflowDefinitionSchema.parse({
      schemaVersion: 1,
      steps: [
        { id: "open", type: "goto", url: "javascript:alert(1)" },
        {
          id: "read",
          type: "extractText",
          locator: { by: "css", value: "h1" },
          saveAs: "heading",
        },
        {
          id: "read",
          type: "extractText",
          locator: { by: "css", value: "h2" },
          saveAs: "heading",
        },
      ],
    });

    expect(validateWorkflowDefinition(definition).map((issue) => issue.code)).toEqual([
      "UNSAFE_URL",
      "DUPLICATE_STEP_ID",
      "DUPLICATE_OUTPUT",
    ]);
  });

  it("rejects unknown step fields and unsupported step types", () => {
    expect(() =>
      workflowDefinitionSchema.parse({
        schemaVersion: 1,
        steps: [{ id: "script", type: "executeJavaScript", source: "alert(1)" }],
      }),
    ).toThrow();
  });

  it("rejects absolute navigation outside registered application origins", () => {
    const definition = workflowDefinitionSchema.parse({
      schemaVersion: 1,
      steps: [{ id: "leave-site", type: "goto", url: "https://evil.example/login" }],
    });

    expect(
      validateWorkflowDefinition(definition, { allowedOrigins: ["https://youtube.com"] }),
    ).toEqual([expect.objectContaining({ code: "UNTRUSTED_ORIGIN", path: "steps.0.url" })]);
  });
});
