import type { RecorderViewport } from "@flits/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RecorderBrowser, RecorderBrowserFactory } from "../src/browser.js";
import { isRecorderUrlAllowed, safeRecorderOrigin } from "../src/policy.js";
import {
  RecorderSessionService,
  type RecorderSessionError,
  type RecorderScope,
  type StartRecorderSessionInput,
} from "../src/session-manager.js";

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
    ]);

    expect((await service.pause(scope, started.id))?.status).toBe("paused");
    expect((await service.resume(scope, started.id))?.status).toBe("recording");
    expect(
      (await service.navigate(scope, started.id, "https://example.com/products"))?.currentUrl,
    ).toBe("https://example.com/products");
    expect((await service.stop(scope, started.id))?.status).toBe("stopped");
    expect(observed).toEqual([
      "recording.paused",
      "recording.resumed",
      "browser.navigated",
      "session.stopping",
      "session.stopped",
    ]);

    unsubscribe();
    expect(await service.pause(scope, "missing")).toBeNull();
    expect(await service.stop(scope, started.id)).toMatchObject({ status: "stopped" });
    await service.close();
    expect(factory.closed).toBe(true);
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

class FakeBrowserFactory implements RecorderBrowserFactory {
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
  private navigated: ((url: string) => void)[] = [];
  private closeListeners: (() => void)[] = [];
  closed = false;

  constructor(readonly viewport: RecorderViewport) {}

  currentUrl() {
    return this.url;
  }

  async navigate(url: string) {
    this.url = url;
    this.emitNavigation(url);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) listener();
  }

  onNavigated(listener: (url: string) => void) {
    this.navigated.push(listener);
  }

  onClosed(listener: () => void) {
    this.closeListeners.push(listener);
  }

  emitNavigation(url: string) {
    this.url = url;
    for (const listener of this.navigated) listener(url);
  }
}

function createService(
  factory: FakeBrowserFactory,
  overrides: Partial<{
    defaultTimeoutMs: number;
    sessionTtlMs: number;
    maxSessions: number;
  }> = {},
) {
  return new RecorderSessionService(
    {
      defaultTimeoutMs: 5_000,
      sessionTtlMs: 60_000,
      maxSessions: 2,
      ...overrides,
    },
    factory,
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
