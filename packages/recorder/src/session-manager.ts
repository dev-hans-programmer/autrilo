import { randomUUID } from "node:crypto";

import type {
  RecorderEvent,
  RecorderEventType,
  RecorderSession,
  RecorderViewport,
} from "@flits/contracts";

import type { RecorderBrowser, RecorderBrowserFactory } from "./browser.js";
import { isRecorderUrlAllowed, normalizeRecorderOrigin, safeRecorderOrigin } from "./policy.js";

export interface RecorderScope {
  organizationId: string;
  projectId: string;
  applicationId: string;
}

export interface StartRecorderSessionInput extends RecorderScope {
  environmentId?: string | undefined;
  startUrl: string;
  allowedOrigins: string[];
  viewport: RecorderViewport;
  createdBy: string;
}

export type RecorderEventListener = (event: RecorderEvent) => void;

export interface RecorderSessionManager {
  start(input: StartRecorderSessionInput): Promise<RecorderSession>;
  list(scope: RecorderScope): RecorderSession[];
  get(scope: RecorderScope, sessionId: string): RecorderSession | null;
  pause(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  resume(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  navigate(scope: RecorderScope, sessionId: string, url: string): Promise<RecorderSession | null>;
  stop(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  subscribe(sessionId: string, listener: RecorderEventListener): () => void;
  events(sessionId: string): RecorderEvent[];
  close(): Promise<void>;
}

export class RecorderSessionError extends Error {
  constructor(
    readonly code: "CAPACITY_EXCEEDED" | "INVALID_STATE" | "ORIGIN_NOT_ALLOWED",
    message: string,
  ) {
    super(message);
    this.name = "RecorderSessionError";
  }
}

interface ManagedSession {
  value: RecorderSession;
  allowedOrigins: Set<string>;
  browser?: RecorderBrowser | undefined;
  events: RecorderEvent[];
  listeners: Set<RecorderEventListener>;
}

export interface RecorderSessionOptions {
  defaultTimeoutMs: number;
  sessionTtlMs: number;
  maxSessions: number;
}

export class RecorderSessionService implements RecorderSessionManager {
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly expiryTimer: NodeJS.Timeout;

  constructor(
    private readonly options: RecorderSessionOptions,
    private readonly browsers: RecorderBrowserFactory,
  ) {
    this.expiryTimer = setInterval(
      () => void this.expireSessions(),
      Math.min(options.sessionTtlMs, 30_000),
    );
    this.expiryTimer.unref();
  }

  async start(input: StartRecorderSessionInput): Promise<RecorderSession> {
    if (this.activeSessionCount() >= this.options.maxSessions) {
      throw new RecorderSessionError(
        "CAPACITY_EXCEEDED",
        `Recorder capacity of ${this.options.maxSessions} active sessions has been reached`,
      );
    }
    const allowedOrigins = new Set(input.allowedOrigins.map(normalizeRecorderOrigin));
    assertAllowedUrl(input.startUrl, allowedOrigins);

    const now = new Date();
    const id = randomUUID();
    const managed: ManagedSession = {
      value: {
        id,
        organizationId: input.organizationId,
        projectId: input.projectId,
        applicationId: input.applicationId,
        environmentId: input.environmentId ?? null,
        status: "starting",
        browserMode: "local-window",
        currentUrl: input.startUrl,
        viewport: input.viewport,
        stepCount: 0,
        createdBy: input.createdBy,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + this.options.sessionTtlMs).toISOString(),
        failure: null,
      },
      allowedOrigins,
      events: [],
      listeners: new Set(),
    };
    this.sessions.set(id, managed);
    this.publish(managed, "session.created", { startUrl: input.startUrl });

    try {
      const browser = await this.browsers.open({
        viewport: input.viewport,
        defaultTimeoutMs: this.options.defaultTimeoutMs,
      });
      managed.browser = browser;
      browser.onNavigated((url) => {
        if (!isRecorderUrlAllowed(url, managed.allowedOrigins)) {
          void this.fail(
            managed,
            `Navigation to non-registered origin was blocked: ${safeRecorderOrigin(url)}`,
          );
          return;
        }
        this.update(managed, { currentUrl: url });
        this.publish(managed, "browser.navigated", { url });
      });
      browser.onClosed(() => {
        if (isActive(managed.value.status)) void this.finish(managed, "session.stopped");
      });
      await browser.navigate(input.startUrl);
      this.update(managed, { status: "recording", currentUrl: browser.currentUrl() });
      this.publish(managed, "browser.ready", { url: browser.currentUrl() });
      return managed.value;
    } catch (error) {
      await this.fail(
        managed,
        error instanceof Error ? error.message : "Browser session failed to start",
      );
      throw error;
    }
  }

  list(scope: RecorderScope): RecorderSession[] {
    return [...this.sessions.values()]
      .map((session) => session.value)
      .filter((session) => matchesScope(session, scope))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  get(scope: RecorderScope, sessionId: string): RecorderSession | null {
    const session = this.sessions.get(sessionId)?.value;
    return session && matchesScope(session, scope) ? session : null;
  }

  async pause(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (managed.value.status !== "recording") {
      throw new RecorderSessionError("INVALID_STATE", "Only a recording session can be paused");
    }
    this.update(managed, { status: "paused" });
    this.publish(managed, "recording.paused");
    return managed.value;
  }

  async resume(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (managed.value.status !== "paused") {
      throw new RecorderSessionError("INVALID_STATE", "Only a paused session can be resumed");
    }
    this.update(managed, { status: "recording" });
    this.publish(managed, "recording.resumed");
    return managed.value;
  }

  async navigate(
    scope: RecorderScope,
    sessionId: string,
    url: string,
  ): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (!isActive(managed.value.status) || !managed.browser) {
      throw new RecorderSessionError("INVALID_STATE", "The recorder browser is not active");
    }
    assertAllowedUrl(url, managed.allowedOrigins);
    await managed.browser.navigate(url);
    this.update(managed, { currentUrl: managed.browser.currentUrl() });
    return managed.value;
  }

  async stop(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (!isActive(managed.value.status)) return managed.value;
    this.update(managed, { status: "stopping" });
    this.publish(managed, "session.stopping");
    await managed.browser?.close();
    await this.finish(managed, "session.stopped");
    return managed.value;
  }

  subscribe(sessionId: string, listener: RecorderEventListener): () => void {
    const managed = this.sessions.get(sessionId);
    if (!managed) return () => undefined;
    managed.listeners.add(listener);
    return () => managed.listeners.delete(listener);
  }

  events(sessionId: string): RecorderEvent[] {
    return [...(this.sessions.get(sessionId)?.events ?? [])];
  }

  async close(): Promise<void> {
    clearInterval(this.expiryTimer);
    await Promise.all(
      [...this.sessions.values()]
        .filter((session) => isActive(session.value.status))
        .map((session) => session.browser?.close()),
    );
    await this.browsers.close();
  }

  private scoped(scope: RecorderScope, sessionId: string): ManagedSession | null {
    const managed = this.sessions.get(sessionId);
    return managed && matchesScope(managed.value, scope) ? managed : null;
  }

  private update(managed: ManagedSession, patch: Partial<RecorderSession>) {
    managed.value = { ...managed.value, ...patch, updatedAt: new Date().toISOString() };
  }

  private publish(
    managed: ManagedSession,
    type: RecorderEventType,
    data: Record<string, unknown> = {},
  ) {
    const event: RecorderEvent = {
      sequence: managed.events.length + 1,
      sessionId: managed.value.id,
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    managed.events.push(event);
    for (const listener of managed.listeners) listener(event);
  }

  private async fail(managed: ManagedSession, failure: string) {
    if (managed.value.status === "failed") return;
    this.update(managed, { status: "failed", failure });
    this.publish(managed, "session.failed", { failure });
    await managed.browser?.close().catch(() => undefined);
  }

  private async finish(managed: ManagedSession, event: "session.stopped" | "session.expired") {
    if (managed.value.status === "stopped" || managed.value.status === "expired") return;
    this.update(managed, { status: event === "session.expired" ? "expired" : "stopped" });
    this.publish(managed, event);
  }

  private activeSessionCount(): number {
    return [...this.sessions.values()].filter((session) => isActive(session.value.status)).length;
  }

  private async expireSessions() {
    const now = Date.now();
    await Promise.all(
      [...this.sessions.values()]
        .filter(
          (session) => isActive(session.value.status) && Date.parse(session.value.expiresAt) <= now,
        )
        .map(async (session) => {
          this.update(session, { status: "expired" });
          this.publish(session, "session.expired");
          await session.browser?.close().catch(() => undefined);
        }),
    );
  }
}

function isActive(status: RecorderSession["status"]): boolean {
  return (
    status === "starting" || status === "recording" || status === "paused" || status === "stopping"
  );
}

function matchesScope(session: RecorderSession, scope: RecorderScope): boolean {
  return (
    session.organizationId === scope.organizationId &&
    session.projectId === scope.projectId &&
    session.applicationId === scope.applicationId
  );
}

function assertAllowedUrl(value: string, allowedOrigins: Set<string>) {
  if (!isRecorderUrlAllowed(value, allowedOrigins)) {
    throw new RecorderSessionError(
      "ORIGIN_NOT_ALLOWED",
      `The URL origin ${safeRecorderOrigin(value)} is not registered for this application`,
    );
  }
}
