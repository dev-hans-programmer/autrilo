import type { Locator } from "@autrilo/workflow";
import { describe, expect, it } from "vitest";

import { executeWorkflow, type BrowserSession } from "../src/index.js";

class FakeSession implements BrowserSession {
  readonly calls: string[] = [];
  closed = false;

  async useContext() {}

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
  async hover(locator: Locator) {
    this.calls.push(`hover:${JSON.stringify(locator)}`);
  }
  async press(_locator: Locator | undefined, key: string) {
    this.calls.push(`press:${key}`);
  }
  async dragAndDrop(source: Locator, target: Locator) {
    this.calls.push(`drag:${JSON.stringify(source)}:${JSON.stringify(target)}`);
  }
  async scroll(_locator: Locator | undefined, deltaX: number, deltaY: number) {
    this.calls.push(`scroll:${deltaX}:${deltaY}`);
  }
  async uploadFile(_locator: Locator, files: string[]) {
    this.calls.push(`upload:${files.join(",")}`);
  }
  async download() {
    return { filename: "report.csv", contentType: "text/csv", bytes: new Uint8Array([1]) };
  }
  async waitForTimeout(durationMs: number) {
    this.calls.push(`timeout:${durationMs}`);
  }
  async waitForLoadState(state: "domcontentloaded" | "load" | "networkidle") {
    this.calls.push(`load:${state}`);
  }
  async waitForUrl(url: string) {
    this.calls.push(`url:${url}`);
  }
  async waitFor(_locator: Locator, state: string) {
    this.calls.push(`wait:${state}`);
  }
  async textContent(locator: Locator) {
    return locator.by === "text" ? locator.value : "Welcome Hasan";
  }
  async inputValue() {
    return "expected value";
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
  it("replays advanced recorder interactions and synchronization controls", async () => {
    const session = new FakeSession();
    const result = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [
          { id: "hover", type: "hover", locator: { by: "text", value: "Menu" } },
          { id: "press", type: "press", key: "Control+K" },
          { id: "scroll", type: "scroll", deltaX: 0, deltaY: 500 },
          { id: "wait", type: "waitForLoadState", state: "networkidle" },
          { id: "url", type: "waitForUrl", url: "**/complete" },
          {
            id: "upload",
            type: "uploadFile",
            locator: { by: "label", value: "Attachment" },
            files: ["{{data.filePath}}"],
          },
          {
            id: "download",
            type: "download",
            locator: { by: "role", role: "button", name: "Export" },
            saveAs: "downloadedFile",
          },
        ],
      },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: { filePath: "/tmp/input.csv" },
      session,
      secretProvider: secrets,
      screenshotMode: "off",
    });

    expect(result.status).toBe("succeeded");
    expect(session.calls).toEqual([
      'hover:{"by":"text","value":"Menu"}',
      "press:Control+K",
      "scroll:0:500",
      "load:networkidle",
      "url:**/complete",
      "upload:/tmp/input.csv",
    ]);
    expect(result.outputs.downloadedFile).toBe("report.csv");
    expect(result.artifacts[0]).toMatchObject({ kind: "download", name: "report.csv" });
  });

  it("executes visibility and value assertions", async () => {
    const session = new FakeSession();
    const result = await executeWorkflow({
      definition: {
        schemaVersion: 1,
        steps: [
          {
            id: "visible",
            type: "assertVisible",
            locator: { by: "testId", value: "result" },
            state: "visible",
            context: { pageId: "page-1" },
          },
          {
            id: "value",
            type: "assertValue",
            locator: { by: "label", value: "Query" },
            expected: "expected value",
            match: "equals",
          },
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
    expect(result.status).toBe("succeeded");
    expect(session.calls).toContain("wait:visible");
  });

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
    expect(result.artifacts).toHaveLength(9);
    expect(result.artifacts.find((artifact) => artifact.name === "result")).toMatchObject({
      stepId: "capture",
      kind: "screenshot",
    });
    expect(result.artifacts[0]).toMatchObject({
      stepId: "open",
      name: "001-open-succeeded",
    });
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
    expect(result.artifacts).toMatchObject([
      { stepId: "assert", name: "001-assert-failed", kind: "screenshot" },
    ]);
    expect(session.closed).toBe(true);
  });

  it("supports failure-only and disabled automatic evidence modes", async () => {
    const definition = {
      schemaVersion: 1 as const,
      steps: [{ id: "open", type: "goto" as const, url: "/" }],
    };
    const base = {
      definition,
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: {},
      secretProvider: secrets,
    };
    const failureOnly = await executeWorkflow({
      ...base,
      session: new FakeSession(),
      screenshotMode: "failures",
    });
    const disabled = await executeWorkflow({
      ...base,
      session: new FakeSession(),
      screenshotMode: "off",
    });
    expect(failureOnly.artifacts).toEqual([]);
    expect(disabled.artifacts).toEqual([]);
  });

  it("retries automatic evidence once during page transitions", async () => {
    class TransitioningSession extends FakeSession {
      attempts = 0;
      override async screenshot() {
        this.attempts += 1;
        if (this.attempts === 1) throw new Error("page is navigating");
        return new Uint8Array([1, 2, 3]);
      }
    }
    const session = new TransitioningSession();
    const result = await executeWorkflow({
      definition: { schemaVersion: 1, steps: [{ id: "open", type: "goto", url: "/" }] },
      baseUrl: "https://example.com",
      allowedOrigins: ["https://example.com"],
      environment: {},
      secretReferences: {},
      data: {},
      session,
      secretProvider: secrets,
    });
    expect(result.artifacts).toMatchObject([{ stepId: "open", name: "001-open-succeeded" }]);
    expect(session.attempts).toBe(2);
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
