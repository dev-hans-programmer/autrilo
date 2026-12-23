import type { RecordedStep, RecorderLiveInput, RecorderViewport } from "@autrilo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  BrowserActionSnapshot,
  BrowserElementSnapshot,
  BrowserElementHoverSnapshot,
  BrowserFrameContext,
  BrowserLiveFrame,
  RecorderBrowser,
  RecorderBrowserFactory,
} from "../src/browser.js";
import { createRecordedTarget, recordedStepDescription } from "../src/locator-engine.js";
import { dispatchRecorderKey } from "../src/playwright-browser.js";
import { compileRecordedSteps, RecorderCompilationError } from "../src/compiler.js";
import { isRecorderUrlAllowed, safeRecorderOrigin } from "../src/policy.js";
import {
  RecorderSessionService,
  type RecorderSessionError,
  type RecorderScope,
  type StartRecorderSessionInput,
} from "../src/session-manager.js";
import { InMemoryRecorderStateStore, type RecorderStateStore } from "../src/state-store.js";

const scope: RecorderScope = {
  organizationId: "organization-one",
  projectId: "project-one",
  applicationId: "application-one",
};

describe("recorder origin policy", () => {
  it("allows registered HTTP origins and rejects credentials or sibling domains", () => {
    const allowed = ["https://example.com/"];

    expect(isRecorderUrlAllowed("https://example.com/products?q=one", allowed)).toBe(true);
    expect(isRecorderUrlAllowed("https://user:secret@example.com", allowed)).toBe(false);
    expect(isRecorderUrlAllowed("https://admin.example.com", allowed)).toBe(false);
    expect(isRecorderUrlAllowed("file:///tmp/private", allowed)).toBe(false);
    expect(isRecorderUrlAllowed("not a URL", allowed)).toBe(false);
    expect(safeRecorderOrigin("not a URL")).toBe("invalid URL");
  });
});

describe("semantic locator engine", () => {
  it("prioritizes unique test contracts and retains ranked alternatives", () => {
    const target = createRecordedTarget(
      element({
        testId: "add-to-cart",
        attributes: { "data-testid": "add-to-cart", "data-qa": "cart-action" },
        uniqueness: {
          ...element().uniqueness,
          testId: true,
          attributes: { "data-testid": true, "data-qa": false },
        },
      }),
      false,
    );

    expect(target).toMatchObject({
      primary: { by: "testId", value: "add-to-cart" },
      confidence: "high",
      fingerprint: { sensitive: false },
    });
    expect(target.candidates.map((candidate) => candidate.source)).toContain("css");
    expect(
      target.candidates.find((candidate) => candidate.reason.includes("data-qa")),
    ).toMatchObject({ score: 66, unique: false });
  });

  it("uses form semantics before placeholders and structural CSS", () => {
    const target = createRecordedTarget(
      element({
        role: null,
        accessibleName: null,
        text: null,
        label: "Email address",
        placeholder: "you@example.com",
        testId: null,
        id: null,
        attributes: {},
        uniqueness: {
          testId: false,
          role: false,
          label: true,
          placeholder: true,
          text: false,
          id: false,
          css: false,
          attributes: {},
        },
      }),
      true,
    );

    expect(target).toMatchObject({
      primary: { by: "label", value: "Email address" },
      confidence: "high",
      fingerprint: { sensitive: true },
    });
  });

  it("falls back safely and produces concise descriptions for every captured action", () => {
    const snapshot = element({
      role: null,
      accessibleName: null,
      text: null,
      label: null,
      placeholder: null,
      testId: null,
      id: null,
      attributes: {},
      uniqueness: {
        testId: false,
        role: false,
        label: false,
        placeholder: false,
        text: false,
        id: false,
        css: false,
        attributes: {},
      },
    });

    expect(createRecordedTarget(snapshot, false)).toMatchObject({
      primary: { by: "css", value: "button#search-button" },
      confidence: "low",
    });
    expect(recordedStepDescription("click", snapshot)).toBe("Click “button”");
    expect(recordedStepDescription("fill", snapshot)).toBe("Fill “button”");
    expect(recordedStepDescription("selectOption", snapshot)).toBe("Select an option in “button”");
  });
});

describe("embedded browser keyboard input", () => {
  it("uses Playwright keyboard events for Backspace and other non-text keys", async () => {
    const keyboard = { down: vi.fn(async () => undefined), up: vi.fn(async () => undefined) };
    const base = {
      type: "key" as const,
      key: "Backspace",
      code: "Backspace",
      text: "",
      modifiers: 0,
      autoRepeat: false,
    };

    await dispatchRecorderKey(keyboard, { ...base, action: "down" });
    await dispatchRecorderKey(keyboard, { ...base, action: "up" });

    expect(keyboard.down).toHaveBeenCalledWith("Backspace");
    expect(keyboard.up).toHaveBeenCalledWith("Backspace");
  });
});

describe("recorder session service", () => {
  afterEach(() => vi.useRealTimers());

  it("runs a scoped session through its complete lifecycle and event stream", async () => {
    const factory = new FakeBrowserFactory();
    const service = createService(factory);
    const observed: string[] = [];
    const started = await service.start(input());
    const unsubscribe = service.subscribe(started.id, (event) => observed.push(event.type));

    expect(started).toMatchObject({ status: "recording", currentUrl: "https://example.com" });
    expect(service.list(scope)).toEqual([started]);
    expect(service.get({ ...scope, projectId: "another-project" }, started.id)).toBeNull();
    expect(service.events(started.id).map((event) => event.type)).toEqual([
      "session.created",
      "browser.navigated",
      "browser.ready",
      "action.recorded",
    ]);
    const inspected = vi.fn();
    const stopLiveView = await service.subscribeLiveView(scope, started.id, vi.fn(), inspected);
    await service.dispatchInput(scope, started.id, {
      type: "pointer",
      action: "down",
      x: 100,
      y: 50,
      button: "left",
      buttons: 1,
      clickCount: 1,
      deltaX: 0,
      deltaY: 0,
      modifiers: 0,
    });
    await service.dispatchInput(scope, started.id, { type: "browser", action: "reload" });
    await service.dispatchInput(scope, started.id, { type: "inspector", active: true });
    expect(factory.instances[0]?.inputs).toHaveLength(3);
    expect(inspected).toHaveBeenCalledWith(
      expect.objectContaining({ target: expect.objectContaining({ confidence: "high" }) }),
    );
    await stopLiveView?.();

    factory.instances[0]?.emitAction(action());
    expect(service.steps(started.id)).toHaveLength(2);
    expect(service.steps(started.id)[1]).toMatchObject({
      type: "click",
      description: "Click “Search”",
      target: { confidence: "high", primary: { by: "role", role: "button", name: "Search" } },
    });

    expect((await service.pause(scope, started.id))?.status).toBe("paused");
    factory.instances[0]?.emitAction(
      action({ type: "fill", value: "super-secret", sensitive: true }),
    );
    expect(service.steps(started.id)).toHaveLength(2);
    expect((await service.resume(scope, started.id))?.status).toBe("recording");
    factory.instances[0]?.emitAction(
      action({ type: "fill", value: "super-secret", sensitive: true }),
    );
    factory.instances[0]?.emitAction(
      action({ type: "fill", value: "super-secret", sensitive: true }),
    );
    expect(service.steps(started.id).at(-1)).toMatchObject({
      type: "fill",
      value: "{{secret.password}}",
      target: { fingerprint: { sensitive: true } },
    });
    expect(
      (await service.navigate(scope, started.id, "https://example.com/products"))?.currentUrl,
    ).toBe("https://example.com/products");
    expect((await service.stop(scope, started.id))?.status).toBe("stopped");
    expect(observed).toEqual([
      "action.recorded",
      "recording.paused",
      "recording.resumed",
      "action.recorded",
      "browser.navigated",
      "action.recorded",
      "session.stopping",
      "session.stopped",
    ]);

    unsubscribe();
    expect(await service.pause(scope, "missing")).toBeNull();
    expect(await service.stop(scope, started.id)).toMatchObject({ status: "stopped" });
    await service.close();
    expect(factory.closed).toBe(true);
  });

  it("updates a consecutive fill on the same field instead of creating duplicate steps", async () => {
    const factory = new FakeBrowserFactory();
    const service = createService(factory);
    const started = await service.start(input());
    const browser = factory.instances[0]!;
    const search = element({
      tag: "input",
      role: "textbox",
      accessibleName: "Search",
      text: null,
      id: "search",
      cssPath: "input#search",
      inputType: "search",
    });

    browser.emitAction(
      action({
        type: "fill",
        value: "Grey",
        target: search,
        timestamp: "2026-12-23T10:00:01.000Z",
      }),
    );
    const firstFill = service.steps(started.id).at(-1)!;
    browser.emitAction(
      action({
        type: "fill",
        value: "Grey jacket",
        target: search,
        timestamp: "2026-12-23T10:00:03.000Z",
      }),
    );

    expect(service.steps(started.id)).toHaveLength(2);
    expect(service.steps(started.id).at(-1)).toMatchObject({
      id: firstFill.id,
      sequence: firstFill.sequence,
      type: "fill",
      value: "Grey jacket",
    });
    expect(service.events(started.id).at(-1)).toMatchObject({
      type: "action.updated",
      step: { id: firstFill.id, value: "Grey jacket" },
    });

    browser.emitAction(action({ target: element({ id: "submit", cssPath: "button#submit" }) }));
    browser.emitAction(
      action({
        type: "fill",
        value: "Blue jacket",
        target: search,
        timestamp: "2026-12-23T10:00:04.000Z",
      }),
    );

    expect(service.steps(started.id).map((step) => step.type)).toEqual([
      "goto",
      "fill",
      "click",
      "fill",
    ]);
    await service.close();
  });

  it("enforces origin, capacity and state transition policies", async () => {
    const factory = new FakeBrowserFactory();
    const service = createService(factory, { maxSessions: 1 });

    await expect(
      service.start(input({ startUrl: "https://unregistered.example" })),
    ).rejects.toMatchObject<Partial<RecorderSessionError>>({ code: "ORIGIN_NOT_ALLOWED" });
    const started = await service.start(input());
    await expect(service.start(input())).rejects.toMatchObject<Partial<RecorderSessionError>>({
      code: "CAPACITY_EXCEEDED",
    });
    await service.pause(scope, started.id);
    await expect(service.pause(scope, started.id)).rejects.toMatchObject<
      Partial<RecorderSessionError>
    >({ code: "INVALID_STATE" });
    await service.stop(scope, started.id);
    await expect(
      service.navigate(scope, started.id, "https://example.com/after-stop"),
    ).rejects.toMatchObject<Partial<RecorderSessionError>>({ code: "INVALID_STATE" });
    await service.close();
  });

  it("arms and cancels visual assertion picking only while recording", async () => {
    const factory = new FakeBrowserFactory();
    const service = createService(factory);
    const started = await service.start(input());
    const browser = factory.instances[0]!;

    await expect(service.startAssertionPicker(scope, started.id)).resolves.toMatchObject({
      status: "recording",
    });
    expect(browser.assertionPickerActive).toBe(true);
    browser.emitAction(action({ type: "assertText", value: "Search results" }));
    expect(service.steps(started.id).at(-1)).toMatchObject({
      type: "assertText",
      assertion: { kind: "text", expected: "Search results", match: "contains" },
    });
    await service.cancelAssertionPicker(scope, started.id);
    expect(browser.assertionPickerActive).toBe(false);

    await service.pause(scope, started.id);
    await expect(service.startAssertionPicker(scope, started.id)).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    expect(await service.startAssertionPicker(scope, "missing")).toBeNull();
    await service.close();
  });

  it("restores durable drafts and marks interrupted browsers as failed", async () => {
    const store = new InMemoryRecorderStateStore();
    const first = createService(new FakeBrowserFactory(), {}, store);
    const started = await first.start(input());
    await vi.waitFor(async () => {
      expect((await store.loadUnexpired(new Date()))[0]?.session.stepRevision).toBe(1);
    });

    const recovered = createService(new FakeBrowserFactory(), {}, store);
    await recovered.initialize();
    expect(recovered.get(scope, started.id)).toMatchObject({
      status: "failed",
      stepRevision: 1,
      failure: "Recorder browser was interrupted by an API restart",
    });
    expect(recovered.steps(started.id)).toMatchObject([{ type: "goto" }]);
    expect(recovered.events(started.id).at(-1)?.type).toBe("session.failed");

    await first.close();
    await recovered.close();
  });

  it("edits a revisioned draft, compiles assertions and marks the workflow commit", async () => {
    const factory = new FakeBrowserFactory();
    const service = createService(factory);
    const started = await service.start(input());
    factory.instances[0]?.emitAction(action());
    await service.pause(scope, started.id);

    expect(service.compile(scope, started.id, 2)?.steps.map((step) => step.type)).toEqual([
      "goto",
      "click",
    ]);
    const source = service.steps(started.id)[1];
    expect(source?.target).toBeTruthy();
    const assertion: RecordedStep = {
      ...source!,
      id: "bd34a86e-71e1-4e9a-a189-35a838b862bd",
      sequence: 3,
      type: "assertText",
      description: "Assert search result",
      value: null,
      assertion: { kind: "text", expected: "Search", match: "contains" },
    };
    const updated = service.updateSteps(scope, started.id, 2, [
      ...service.steps(started.id),
      assertion,
    ]);

    expect(updated).toMatchObject({ revision: 3, items: [{ sequence: 1 }, {}, { sequence: 3 }] });
    expect(service.compile(scope, started.id, 3)?.steps.at(-1)).toMatchObject({
      type: "assertText",
      expected: "Search",
      match: "contains",
    });
    expect(() => service.compile(scope, started.id, 2)).toThrowError(
      expect.objectContaining({ code: "REVISION_CONFLICT" }),
    );
    expect(service.beginCommit(scope, started.id, 3)).not.toBeNull();
    expect(
      service.markCommitted(scope, started.id, 3, "90a8cb2e-ef0f-4d30-9dda-7c4243af934f"),
    ).toMatchObject({ committedWorkflowId: "90a8cb2e-ef0f-4d30-9dda-7c4243af934f" });
    await service.close();
  });

  it("records browser startup failures and disallowed top-level redirects", async () => {
    const factory = new FakeBrowserFactory();
    factory.openError = new Error("Chromium unavailable");
    const service = createService(factory);

    await expect(service.start(input())).rejects.toThrow("Chromium unavailable");
    expect(service.list(scope)[0]).toMatchObject({
      status: "failed",
      failure: "Chromium unavailable",
    });
    await service.close();

    const redirectFactory = new FakeBrowserFactory();
    const redirectService = createService(redirectFactory);
    const started = await redirectService.start(input());
    redirectFactory.instances[0]?.emitNavigation("https://evil.example/phishing");
    await vi.waitFor(() =>
      expect(redirectService.get(scope, started.id)).toMatchObject({ status: "failed" }),
    );
    expect(redirectService.events(started.id).at(-1)).toMatchObject({
      type: "session.failed",
      data: { failure: expect.stringContaining("non-registered origin") },
    });
    await redirectService.close();
  });

  it("expires active browser leases and closes remaining resources on shutdown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T10:00:00.000Z"));
    const factory = new FakeBrowserFactory();
    const service = createService(factory, { sessionTtlMs: 100 });
    const started = await service.start(input());

    await vi.advanceTimersByTimeAsync(101);

    expect(service.get(scope, started.id)).toMatchObject({ status: "expired" });
    expect(factory.instances[0]?.closed).toBe(true);
    expect(service.events(started.id).at(-1)?.type).toBe("session.expired");
    await service.close();
  });
});

describe("recording compiler boundaries", () => {
  it("compiles text, visibility and value assertion contracts", () => {
    const base = {
      ...recordedStep(),
      target: createRecordedTarget(element(), false),
    };
    const definition = compileRecordedSteps([
      {
        ...base,
        type: "assertText",
        assertion: { kind: "text", expected: "Results", match: "contains" },
      },
      {
        ...base,
        id: "04032c57-4c4c-43ac-a701-4ccfeacf4f0f",
        sequence: 2,
        type: "assertVisible",
        assertion: { kind: "visible", state: "visible" },
      },
      {
        ...base,
        id: "c56dcc2e-1dfd-4d30-bb17-09fa996f8b7a",
        sequence: 3,
        type: "assertValue",
        assertion: { kind: "value", expected: "query", match: "equals" },
      },
    ]);
    expect(definition.steps.map((step) => step.type)).toEqual([
      "assertText",
      "assertVisible",
      "assertValue",
    ]);

    expect(() =>
      compileRecordedSteps([{ ...base, type: "assertText", assertion: null }]),
    ).toThrowError(RecorderCompilationError);
  });

  it("compiles empty fills and frame context while rejecting empty selections", () => {
    const base = recordedStep();
    const steps: RecordedStep[] = [
      base,
      {
        ...base,
        id: "7d7c0f5a-fc45-44e4-b2a5-42b085590982",
        sequence: 2,
        type: "fill",
        value: "",
        target: createRecordedTarget(element(), false),
      },
      {
        ...base,
        id: "04032c57-4c4c-43ac-a701-4ccfeacf4f0f",
        sequence: 3,
        frame: { ...base.frame, isMainFrame: false },
      },
      {
        ...base,
        id: "c56dcc2e-1dfd-4d30-bb17-09fa996f8b7a",
        sequence: 4,
        frame: { ...base.frame, pageId: "page-2" },
      },
      {
        ...base,
        id: "a953941c-d947-463c-846b-28f81fd1a990",
        sequence: 5,
        type: "selectOption",
        value: "",
        target: createRecordedTarget(element(), false),
      },
    ];

    expect(() => compileRecordedSteps(steps)).toThrowError(RecorderCompilationError);
    try {
      compileRecordedSteps(steps);
    } catch (error) {
      expect((error as RecorderCompilationError).issues.map((item) => item.message)).toEqual([
        "Selection steps require a non-empty value",
      ]);
    }
    const compiled = compileRecordedSteps(steps.filter((step) => step.sequence !== 5));
    expect(compiled.steps[1]).toMatchObject({ type: "fill", value: "" });
    expect(compiled.steps[2]?.context).toEqual({
      pageId: "page-1",
      frame: { name: "", url: "https://example.com" },
    });
    expect(compiled.steps[3]?.context).toEqual({ pageId: "page-2" });
  });
});

class FakeBrowserFactory implements RecorderBrowserFactory {
  readonly mode = "embedded-stream" as const;
  instances: FakeBrowser[] = [];
  openError: Error | null = null;
  closed = false;

  async open(options: { viewport: RecorderViewport; defaultTimeoutMs: number }) {
    if (this.openError) throw this.openError;
    const browser = new FakeBrowser(options.viewport);
    this.instances.push(browser);
    return browser;
  }

  async close() {
    this.closed = true;
  }
}

class FakeBrowser implements RecorderBrowser {
  private url = "about:blank";
  private navigated: ((frame: BrowserFrameContext) => void)[] = [];
  private actions: ((action: BrowserActionSnapshot) => void)[] = [];
  private closeListeners: (() => void)[] = [];
  inputs: RecorderLiveInput[] = [];
  closed = false;
  assertionPickerActive = false;

  constructor(readonly viewport: RecorderViewport) {}

  currentUrl() {
    return this.url;
  }

  async navigate(url: string) {
    this.url = url;
    this.emitNavigation(url);
  }
  async startAssertionPicker() {
    this.assertionPickerActive = true;
  }
  async cancelAssertionPicker() {
    this.assertionPickerActive = false;
  }
  async subscribeLiveView(
    _frameListener: (frame: BrowserLiveFrame) => void,
    elementListener: (element: BrowserElementHoverSnapshot) => void,
  ) {
    elementListener({
      target: element(),
      frame: { pageId: "page-1", url: this.url, name: "", isMainFrame: true },
    });
    return async () => undefined;
  }
  async dispatchInput(input: RecorderLiveInput) {
    this.inputs.push(input);
  }
  async storageState() {
    return JSON.stringify({ cookies: [], origins: [] });
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) listener();
  }

  onNavigated(listener: (frame: BrowserFrameContext) => void) {
    this.navigated.push(listener);
  }

  onAction(listener: (action: BrowserActionSnapshot) => void) {
    this.actions.push(listener);
  }

  onClosed(listener: () => void) {
    this.closeListeners.push(listener);
  }

  emitNavigation(url: string) {
    this.url = url;
    const frame = { pageId: "page-1", url, name: "", isMainFrame: true };
    for (const listener of this.navigated) listener(frame);
  }

  emitAction(value: BrowserActionSnapshot) {
    for (const listener of this.actions) listener(value);
  }
}

function createService(
  factory: FakeBrowserFactory,
  overrides: Partial<{
    defaultTimeoutMs: number;
    sessionTtlMs: number;
    maxSessions: number;
    authStateEncryptionKey: string;
  }> = {},
  store?: RecorderStateStore,
) {
  return new RecorderSessionService(
    {
      defaultTimeoutMs: 5_000,
      sessionTtlMs: 60_000,
      maxSessions: 2,
      authStateEncryptionKey: "test-auth-state-encryption-key-000000",
      ...overrides,
    },
    factory,
    store,
  );
}

function input(overrides: Partial<StartRecorderSessionInput> = {}): StartRecorderSessionInput {
  return {
    ...scope,
    startUrl: "https://example.com",
    allowedOrigins: ["https://example.com"],
    viewport: { width: 1280, height: 720 },
    createdBy: "tester",
    ...overrides,
  };
}

function action(overrides: Partial<BrowserActionSnapshot> = {}): BrowserActionSnapshot {
  return {
    type: "click",
    value: null,
    sensitive: false,
    target: element(),
    frame: {
      pageId: "page-1",
      url: "https://example.com",
      name: "",
      isMainFrame: true,
    },
    timestamp: "2026-12-23T10:00:00.000Z",
    ...overrides,
  };
}

function element(overrides: Partial<BrowserElementSnapshot> = {}): BrowserElementSnapshot {
  return {
    tag: "button",
    role: "button",
    accessibleName: "Search",
    text: "Search",
    label: null,
    placeholder: null,
    testId: null,
    id: "search-button",
    cssPath: "button#search-button",
    inputType: null,
    attributes: { id: "search-button" },
    uniqueness: {
      testId: false,
      role: true,
      label: false,
      placeholder: false,
      text: true,
      id: true,
      css: true,
      attributes: {},
    },
    ...overrides,
  };
}

function recordedStep(overrides: Partial<RecordedStep> = {}): RecordedStep {
  return {
    id: "83b28a75-cbb4-41d2-9c5d-2e150705a979",
    sequence: 1,
    type: "goto",
    description: "Navigate to example.com",
    url: "https://example.com",
    value: null,
    target: null,
    assertion: null,
    frame: { pageId: "page-1", url: "https://example.com", name: "", isMainFrame: true },
    recordedAt: "2026-12-23T10:00:00.000Z",
    ...overrides,
  };
}
