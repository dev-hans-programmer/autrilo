import type { Locator } from "@flits/workflow";
import { describe, expect, it } from "vitest";

import { executeWorkflow, type BrowserSession } from "../src/index.js";

class FakeSession implements BrowserSession {
  readonly calls: string[] = [];
  closed = false;

  async goto(url: string) {
    this.calls.push(`goto:${url}`);
  }
  async click(locator: Locator) {
    this.calls.push(`click:${JSON.stringify(locator)}`);
  }
  async fill(locator: Locator, value: string) {
    this.calls.push(`fill:${JSON.stringify(locator)}:${value}`);
  }
  async selectOption(_locator: Locator, value: string) {
    this.calls.push(`select:${value}`);
  }
  async waitFor(_locator: Locator, state: string) {
    this.calls.push(`wait:${state}`);
  }
  async textContent(locator: Locator) {
    return locator.by === "text" ? locator.value : "Welcome Hasan";
  }
  async screenshot() {
    return new Uint8Array([1, 2, 3]);
  }
  async close() {
    this.closed = true;
  }
}

const secrets = { resolve: async () => "secret-value" };

describe("workflow execution engine", () => {
  it("executes generic steps with data, environment and output templates", async () => {
    const session = new FakeSession();
    const result = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [
          { id: "open", type: "goto", url: "/search?q={{data.query}}" },
          {
            id: "fill",
            type: "fill",
            locator: { by: "label", value: "Search {{env.locale}}" },
            value: "{{data.query}}",
          },
          { id: "click", type: "click", locator: { by: "css", value: "button.submit" } },
          {
            id: "password",
            type: "fill",
            locator: { by: "placeholder", value: "Password" },
            value: "{{secret.password}}",
          },
          {
            id: "select",
            type: "selectOption",
            locator: { by: "label", value: "Locale" },
            value: "{{env.locale}}",
          },
          {
            id: "wait",
            type: "waitFor",
            locator: { by: "testId", value: "results" },
            state: "visible",
          },
          {
            id: "extract",
            type: "extractText",
            locator: { by: "role", role: "heading", name: "Welcome {{data.name}}" },
            saveAs: "heading",
          },
          {
            id: "assert",
            type: "assertText",
            locator: { by: "role", role: "heading" },
            expected: "{{output.heading}}",
            match: "equals",
          },
          { id: "capture", type: "screenshot", name: "result", fullPage: true },
        ],
      },
      baseUrl: "https://example.com/app",
      allowedOrigins: ["https://example.com"],
      environment: { locale: "en-IN" },
      secretReferences: { password: "env://PASSWORD" },
      data: { query: "playwright", name: "Hasan" },
      session,
      secretProvider: secrets,
    });

    expect(result.status).toBe("succeeded");
    expect(result.outputs).toEqual({ heading: "Welcome Hasan" });
    expect(result.steps).toHaveLength(9);
    expect(result.artifacts[0]).toMatchObject({ name: "result", kind: "screenshot" });
    expect(session.calls[0]).toBe("goto:https://example.com/search?q=playwright");
    expect(session.closed).toBe(true);
  });

  it("stops on assertion failure and always closes the browser session", async () => {
    const session = new FakeSession();
    const result = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [
          {
            id: "assert",
            type: "assertText",
            locator: { by: "role", role: "heading" },
            expected: "Goodbye",
            match: "equals",
          },
          { id: "never", type: "click", locator: { by: "text", value: "Never" } },
        ],
      },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: {},
      session,
      secretProvider: secrets,
    });

    expect(result).toMatchObject({
      status: "failed",
      errorCode: "ASSERTION_FAILED",
      steps: [{ stepId: "assert", status: "failed" }],
    });
    expect(session.closed).toBe(true);
  });

  it("blocks navigation after template interpolation when the origin is not trusted", async () => {
    const result = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [{ id: "open", type: "goto", url: "{{data.target}}" }],
      },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: { target: "https://evil.example/path" },
      session: new FakeSession(),
      secretProvider: secrets,
    });

    expect(result).toMatchObject({ status: "failed", errorCode: "UNTRUSTED_ORIGIN" });
  });

  it("classifies missing values and browser adapter failures", async () => {
    const missing = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [{ id: "open", type: "goto", url: "/{{data.missing}}" }],
      },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: {},
      session: new FakeSession(),
      secretProvider: secrets,
    });
    expect(missing.errorCode).toBe("MISSING_TEMPLATE_VALUE");

    class FailingSession extends FakeSession {
      override async click() {
        throw new Error("element unavailable");
      }
    }
    const browserFailure = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [{ id: "click", type: "click", locator: { by: "text", value: "Submit" } }],
      },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: {},
      session: new FailingSession(),
      secretProvider: secrets,
    });
    expect(browserFailure).toMatchObject({
      status: "failed",
      errorCode: "BROWSER_ERROR",
      errorMessage: "Browser action failed",
    });
  });
});
