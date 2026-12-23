import { randomUUID } from "node:crypto";

import type {
  PersistedRecorderState,
  RecorderEvent,
  RecorderEventType,
  RecorderLiveInput,
  RecordedFrame,
  RecordedStep,
  RecordedStepListResponse,
  RecordedTarget,
  RecorderSession,
  RecorderViewport,
  WorkflowDefinition,
} from "@autrilo/contracts";

import type {
  BrowserActionSnapshot,
  BrowserFrameContext,
  BrowserElementHoverSnapshot,
  BrowserLiveFrame,
  RecorderBrowser,
  RecorderBrowserFactory,
} from "./browser.js";
import { compileRecordedSteps } from "./compiler.js";
import { createRecordedTarget, recordedStepDescription } from "./locator-engine.js";
import { isRecorderUrlAllowed, normalizeRecorderOrigin, safeRecorderOrigin } from "./policy.js";
import { sealAuthState } from "./auth-state.js";
import type { RecorderStateStore } from "./state-store.js";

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
export type RecorderLiveFrameListener = (frame: BrowserLiveFrame) => void;
export type RecorderLiveElementListener = (element: {
  target: RecordedTarget;
  frame: RecordedFrame;
}) => void;

export interface RecorderSessionManager {
  start(input: StartRecorderSessionInput): Promise<RecorderSession>;
  list(scope: RecorderScope): RecorderSession[];
  get(scope: RecorderScope, sessionId: string): RecorderSession | null;
  pause(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  resume(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  navigate(scope: RecorderScope, sessionId: string, url: string): Promise<RecorderSession | null>;
  startAssertionPicker(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  cancelAssertionPicker(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  stop(scope: RecorderScope, sessionId: string): Promise<RecorderSession | null>;
  subscribe(sessionId: string, listener: RecorderEventListener): () => void;
  subscribeLiveView(
    scope: RecorderScope,
    sessionId: string,
    frameListener: RecorderLiveFrameListener,
    elementListener: RecorderLiveElementListener,
  ): Promise<(() => Promise<void>) | null>;
  dispatchInput(
    scope: RecorderScope,
    sessionId: string,
    input: RecorderLiveInput,
  ): Promise<RecorderSession | null>;
  captureAuthState(scope: RecorderScope, sessionId: string): Promise<string | null>;
  events(sessionId: string): RecorderEvent[];
  steps(sessionId: string): RecordedStep[];
  updateSteps(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
    steps: RecordedStep[],
  ): RecordedStepListResponse | null;
  compile(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
  ): WorkflowDefinition | null;
  beginCommit(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
  ): WorkflowDefinition | null;
  markCommitted(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
    workflowId: string,
  ): RecorderSession | null;
  releaseCommit(scope: RecorderScope, sessionId: string, expectedRevision: number): void;
  close(): Promise<void>;
}

export class RecorderSessionError extends Error {
  constructor(
    readonly code:
      "CAPACITY_EXCEEDED" | "INVALID_STATE" | "ORIGIN_NOT_ALLOWED" | "REVISION_CONFLICT",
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
  steps: RecordedStep[];
  listeners: Set<RecorderEventListener>;
  activeFrame: BrowserFrameContext;
  lastCoalescedAction?: { key: string; at: number } | undefined;
  committingRevision?: number | undefined;
}

export interface RecorderSessionOptions {
  defaultTimeoutMs: number;
  sessionTtlMs: number;
  maxSessions: number;
  authStateEncryptionKey: string;
  observe?: ((observation: RecorderObservation) => void) | undefined;
  onPersistenceError?: ((error: unknown, sessionId: string) => void) | undefined;
}

export interface RecorderObservation {
  eventType: RecorderEventType;
  sessionId: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  status: RecorderSession["status"];
  actionType?: RecordedStep["type"] | undefined;
  locatorConfidence?: "high" | "medium" | "low" | undefined;
  locatorSource?: string | undefined;
  pageId?: string | undefined;
  isMainFrame?: boolean | undefined;
  captureLagMs?: number | undefined;
}

export class RecorderSessionService implements RecorderSessionManager {
  private readonly sessions = new Map<string, ManagedSession>();
  private readonly expiryTimer: NodeJS.Timeout;
  private persistenceQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: RecorderSessionOptions,
    private readonly browsers: RecorderBrowserFactory,
    private readonly store?: RecorderStateStore,
  ) {
    this.expiryTimer = setInterval(
      () => void this.expireSessions(),
      Math.min(options.sessionTtlMs, 30_000),
    );
    this.expiryTimer.unref();
  }

  async initialize(): Promise<void> {
    if (!this.store) return;
    const now = new Date();
    await this.store.deleteExpired(now);
    for (const persisted of await this.store.loadUnexpired(now)) {
      if (this.sessions.has(persisted.session.id)) continue;
      const wasActive = isActive(persisted.session.status);
      const managed: ManagedSession = {
        value: wasActive
          ? {
              ...persisted.session,
              status: "failed",
              failure: "Recorder browser was interrupted by an API restart",
              updatedAt: now.toISOString(),
            }
          : persisted.session,
        allowedOrigins: new Set(persisted.allowedOrigins),
        events: [...persisted.events],
        steps: [...persisted.steps],
        listeners: new Set(),
        activeFrame: persisted.activeFrame,
      };
      this.sessions.set(managed.value.id, managed);
      if (wasActive) {
        this.publish(managed, "session.failed", { failure: managed.value.failure });
      }
    }
    await this.persistenceQueue;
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
        browserMode: this.browsers.mode,
        currentUrl: input.startUrl,
        viewport: input.viewport,
        stepCount: 0,
        stepRevision: 0,
        committedWorkflowId: null,
        createdBy: input.createdBy,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + this.options.sessionTtlMs).toISOString(),
        failure: null,
      },
      allowedOrigins,
      events: [],
      steps: [],
      listeners: new Set(),
      activeFrame: {
        pageId: "page-1",
        url: input.startUrl,
        name: "",
        isMainFrame: true,
      },
    };
    this.sessions.set(id, managed);
    this.publish(managed, "session.created", { startUrl: input.startUrl });

    try {
      const browser = await this.browsers.open({
        viewport: input.viewport,
        defaultTimeoutMs: this.options.defaultTimeoutMs,
      });
      managed.browser = browser;
      browser.onNavigated((navigation) => {
        if (!isRecorderUrlAllowed(navigation.url, managed.allowedOrigins)) {
          void this.fail(
            managed,
            `Navigation to non-registered origin was blocked: ${safeRecorderOrigin(navigation.url)}`,
          );
          return;
        }
        managed.activeFrame = navigation;
        this.update(managed, { currentUrl: navigation.url });
        this.publish(managed, "browser.navigated", {
          url: navigation.url,
          pageId: navigation.pageId,
        });
        this.recordGoto(managed, navigation.url);
      });
      browser.onAction((action) => this.recordAction(managed, action));
      browser.onClosed(() => {
        if (isActive(managed.value.status)) void this.finish(managed, "session.stopped");
      });
      await browser.navigate(input.startUrl);
      this.update(managed, { status: "recording", currentUrl: browser.currentUrl() });
      this.publish(managed, "browser.ready", { url: browser.currentUrl() });
      this.recordGoto(managed, browser.currentUrl());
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

  async startAssertionPicker(
    scope: RecorderScope,
    sessionId: string,
  ): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (managed.value.status !== "recording" || !managed.browser) {
      throw new RecorderSessionError(
        "INVALID_STATE",
        "Assertion picking requires active recording",
      );
    }
    await managed.browser.startAssertionPicker();
    this.publish(managed, "assertion.picker.started");
    return managed.value;
  }

  async cancelAssertionPicker(
    scope: RecorderScope,
    sessionId: string,
  ): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    await managed.browser?.cancelAssertionPicker();
    this.publish(managed, "assertion.picker.cancelled");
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

  async subscribeLiveView(
    scope: RecorderScope,
    sessionId: string,
    frameListener: RecorderLiveFrameListener,
    elementListener: RecorderLiveElementListener,
  ): Promise<(() => Promise<void>) | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (!isActive(managed.value.status) || !managed.browser) {
      throw new RecorderSessionError("INVALID_STATE", "The recorder browser is not active");
    }
    return managed.browser.subscribeLiveView(
      frameListener,
      (element: BrowserElementHoverSnapshot) =>
        elementListener({
          target: createRecordedTarget(element.target, false),
          frame: element.frame,
        }),
    );
  }

  async dispatchInput(
    scope: RecorderScope,
    sessionId: string,
    input: RecorderLiveInput,
  ): Promise<RecorderSession | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (managed.value.status !== "recording" || !managed.browser) {
      throw new RecorderSessionError(
        "INVALID_STATE",
        "Browser input requires an active recording session",
      );
    }
    await managed.browser.dispatchInput(input);
    return managed.value;
  }

  async captureAuthState(scope: RecorderScope, sessionId: string): Promise<string | null> {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    if (!isActive(managed.value.status) || !managed.browser) {
      throw new RecorderSessionError("INVALID_STATE", "The recorder browser is not active");
    }
    const token = sealAuthState(
      await managed.browser.storageState(),
      this.options.authStateEncryptionKey,
    );
    this.publish(managed, "auth.state.captured");
    return token;
  }

  events(sessionId: string): RecorderEvent[] {
    return [...(this.sessions.get(sessionId)?.events ?? [])];
  }

  steps(sessionId: string): RecordedStep[] {
    return [...(this.sessions.get(sessionId)?.steps ?? [])];
  }

  updateSteps(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
    steps: RecordedStep[],
  ): RecordedStepListResponse | null {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    this.assertRevision(managed, expectedRevision);
    if (managed.committingRevision !== undefined) {
      throw new RecorderSessionError(
        "INVALID_STATE",
        "The recorder draft is being committed; retry after the commit completes",
      );
    }
    const ids = new Set<string>();
    for (const step of steps) {
      assertAllowedUrl(step.url, managed.allowedOrigins);
      if (ids.has(step.id)) {
        throw new RecorderSessionError("INVALID_STATE", `Duplicate recorded step ID: ${step.id}`);
      }
      ids.add(step.id);
    }
    managed.steps = steps.map((step, index) => ({ ...step, sequence: index + 1 }));
    const revision = managed.value.stepRevision + 1;
    this.update(managed, {
      stepCount: managed.steps.length,
      stepRevision: revision,
      committedWorkflowId: null,
    });
    this.publish(managed, "draft.updated", { revision, stepCount: managed.steps.length });
    return { items: this.steps(sessionId), revision };
  }

  compile(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
  ): WorkflowDefinition | null {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    this.assertRevision(managed, expectedRevision);
    if (["starting", "recording", "stopping"].includes(managed.value.status)) {
      throw new RecorderSessionError(
        "INVALID_STATE",
        "Pause or stop the recorder before creating a workflow draft",
      );
    }
    return compileRecordedSteps(managed.steps);
  }

  beginCommit(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
  ): WorkflowDefinition | null {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    this.assertRevision(managed, expectedRevision);
    if (managed.value.committedWorkflowId) return this.compile(scope, sessionId, expectedRevision);
    if (managed.committingRevision !== undefined) {
      throw new RecorderSessionError(
        "INVALID_STATE",
        "A workflow commit is already in progress for this recorder draft",
      );
    }
    const definition = this.compile(scope, sessionId, expectedRevision);
    managed.committingRevision = expectedRevision;
    return definition;
  }

  markCommitted(
    scope: RecorderScope,
    sessionId: string,
    expectedRevision: number,
    workflowId: string,
  ): RecorderSession | null {
    const managed = this.scoped(scope, sessionId);
    if (!managed) return null;
    this.assertRevision(managed, expectedRevision);
    if (managed.committingRevision !== expectedRevision) {
      throw new RecorderSessionError("INVALID_STATE", "No matching workflow commit is in progress");
    }
    managed.committingRevision = undefined;
    this.update(managed, { committedWorkflowId: workflowId });
    this.publish(managed, "workflow.committed", { workflowId, revision: expectedRevision });
    return managed.value;
  }

  releaseCommit(scope: RecorderScope, sessionId: string, expectedRevision: number): void {
    const managed = this.scoped(scope, sessionId);
    if (managed?.committingRevision === expectedRevision) managed.committingRevision = undefined;
  }

  async close(): Promise<void> {
    clearInterval(this.expiryTimer);
    await Promise.all(
      [...this.sessions.values()]
        .filter((session) => isActive(session.value.status))
        .map((session) => session.browser?.close()),
    );
    await this.browsers.close();
    await this.persistenceQueue;
  }

  private scoped(scope: RecorderScope, sessionId: string): ManagedSession | null {
    const managed = this.sessions.get(sessionId);
    return managed && matchesScope(managed.value, scope) ? managed : null;
  }

  private update(managed: ManagedSession, patch: Partial<RecorderSession>) {
    managed.value = { ...managed.value, ...patch, updatedAt: new Date().toISOString() };
  }

  private assertRevision(managed: ManagedSession, expectedRevision: number) {
    if (managed.value.stepRevision !== expectedRevision) {
      throw new RecorderSessionError(
        "REVISION_CONFLICT",
        `Recorder draft revision ${expectedRevision} is stale; current revision is ${managed.value.stepRevision}`,
      );
    }
  }

  private publish(
    managed: ManagedSession,
    type: RecorderEventType,
    data: Record<string, unknown> = {},
    step?: RecordedStep,
  ) {
    const event: RecorderEvent = {
      sequence: managed.events.length + 1,
      sessionId: managed.value.id,
      type,
      timestamp: new Date().toISOString(),
      data,
      ...(step ? { step } : {}),
    };
    managed.events.push(event);
    this.observe(managed, event);
    for (const listener of managed.listeners) listener(event);
    this.persist(managed);
  }

  private persist(managed: ManagedSession): void {
    if (!this.store) return;
    const state: PersistedRecorderState = {
      session: managed.value,
      allowedOrigins: [...managed.allowedOrigins],
      events: [...managed.events],
      steps: [...managed.steps],
      activeFrame: managed.activeFrame,
      persistedAt: new Date().toISOString(),
    };
    this.persistenceQueue = this.persistenceQueue
      .then(() => this.store?.save(state))
      .then(() => undefined)
      .catch((error: unknown) => {
        this.options.onPersistenceError?.(error, managed.value.id);
      });
  }

  private observe(managed: ManagedSession, event: RecorderEvent) {
    if (!this.options.observe) return;
    const captureLagMs = event.step
      ? Math.max(0, Date.parse(event.timestamp) - Date.parse(event.step.recordedAt))
      : undefined;
    try {
      this.options.observe({
        eventType: event.type,
        sessionId: managed.value.id,
        organizationId: managed.value.organizationId,
        projectId: managed.value.projectId,
        applicationId: managed.value.applicationId,
        status: managed.value.status,
        ...(event.step
          ? {
              actionType: event.step.type,
              pageId: event.step.frame.pageId,
              isMainFrame: event.step.frame.isMainFrame,
              ...(captureLagMs === undefined ? {} : { captureLagMs }),
              ...(event.step.target
                ? {
                    locatorConfidence: event.step.target.confidence,
                    locatorSource: event.step.target.candidates[0]?.source,
                  }
                : {}),
            }
          : {}),
      });
    } catch {
      // Telemetry must never interrupt browser capture.
    }
  }

  private recordGoto(managed: ManagedSession, url: string) {
    if (managed.value.status !== "recording") return;
    const step: RecordedStep = {
      id: randomUUID(),
      sequence: managed.steps.length + 1,
      type: "goto",
      description: `Navigate to ${safeRecorderOrigin(url)}`,
      url,
      value: null,
      target: null,
      assertion: null,
      frame: { ...managed.activeFrame, url },
      recordedAt: new Date().toISOString(),
    };
    this.storeStep(managed, step);
  }

  private recordAction(managed: ManagedSession, action: BrowserActionSnapshot) {
    if (managed.value.status !== "recording") return;
    if (action.type === "click") {
      managed.lastCoalescedAction = undefined;
    } else {
      const at = Date.parse(action.timestamp);
      const key = JSON.stringify([
        action.type,
        action.value,
        action.target.cssPath,
        action.frame.pageId,
        action.frame.url,
      ]);
      if (
        managed.lastCoalescedAction?.key === key &&
        Number.isFinite(at) &&
        at - managed.lastCoalescedAction.at >= 0 &&
        at - managed.lastCoalescedAction.at <= 750
      ) {
        return;
      }
      managed.lastCoalescedAction = { key, at };
    }
    const previous = managed.steps.at(-1);
    const step: RecordedStep = {
      id: randomUUID(),
      sequence: managed.steps.length + 1,
      type: action.type,
      description: recordedStepDescription(action.type, action.target),
      url: action.frame.url,
      value:
        action.type === "uploadFile"
          ? JSON.stringify(["{{data.filePath}}"])
          : action.sensitive
            ? "{{secret.password}}"
            : action.value,
      target: createRecordedTarget(action.target, action.sensitive),
      ...(action.secondaryTarget
        ? { secondaryTarget: createRecordedTarget(action.secondaryTarget, false) }
        : {}),
      assertion:
        action.type === "assertText"
          ? { kind: "text", expected: action.value ?? "Expected text", match: "contains" }
          : null,
      frame: action.frame,
      recordedAt: action.timestamp,
    };
    if (
      (action.type === "fill" || action.type === "scroll") &&
      previous?.type === action.type &&
      previous.target &&
      sameActionTarget(previous, action)
    ) {
      this.replaceStep(managed, managed.steps.length - 1, {
        ...step,
        id: previous.id,
        sequence: previous.sequence,
      });
      return;
    }
    if (
      action.type === "download" &&
      previous?.type === "click" &&
      previous.target &&
      sameActionTarget(previous, action)
    ) {
      this.replaceStep(managed, managed.steps.length - 1, {
        ...step,
        id: previous.id,
        sequence: previous.sequence,
      });
      return;
    }
    this.storeStep(managed, step);
    if (action.type === "assertText") this.publish(managed, "assertion.picker.cancelled");
  }

  private storeStep(managed: ManagedSession, step: RecordedStep) {
    managed.steps.push(step);
    const revision = managed.value.stepRevision + 1;
    this.update(managed, { stepCount: managed.steps.length, stepRevision: revision });
    this.publish(managed, "action.recorded", { stepId: step.id, revision }, step);
  }

  private replaceStep(managed: ManagedSession, index: number, step: RecordedStep) {
    managed.steps[index] = step;
    const revision = managed.value.stepRevision + 1;
    this.update(managed, { stepRevision: revision, committedWorkflowId: null });
    this.publish(managed, "action.updated", { stepId: step.id, revision }, step);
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

function sameActionTarget(step: RecordedStep, action: BrowserActionSnapshot): boolean {
  return (
    step.frame.pageId === action.frame.pageId &&
    step.frame.url === action.frame.url &&
    step.target?.fingerprint.cssPath === action.target.cssPath
  );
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
