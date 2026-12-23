import type {
  DatasetDefinition,
  Locator,
  RecordedStep,
  RecorderEvent,
  RecorderLiveInput,
  RecorderSession,
  RecorderSessionStatus,
  RecorderWorkflowPreview,
  RecordedFrame,
  RecordedTarget,
} from "@autrilo/contracts";
import { datasetDefinitionSchema } from "@autrilo/contracts";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { api, ApiClientError, parseRecorderEvent, parseRecorderLiveMessage } from "../../api.js";
import { Icon } from "../../components/Icon.js";
import { Button, EmptyState, PageHeader } from "../../components/Ui.js";
import { shortId, slugify } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";
import {
  addDatasetColumn,
  bindableRecordedValue,
  bindRecordedStep,
  collectDatasetBindings,
  datasetCellLabel,
  datasetColumns,
  datasetFieldPattern,
  readDatasetPath,
  validateDatasetBindings,
} from "./datasetBindings.js";

const activeStatuses = new Set<RecorderSessionStatus>([
  "starting",
  "recording",
  "paused",
  "stopping",
]);

export function RecorderStudioPage({ onOpenWorkflows }: { onOpenWorkflows: () => void }) {
  const workspace = useWorkspace();
  const [session, setSession] = useState<RecorderSession | null>(null);
  const [events, setEvents] = useState<RecorderEvent[]>([]);
  const [steps, setSteps] = useState<RecordedStep[]>([]);
  const [stepRevision, setStepRevision] = useState(0);
  const [draftDirty, setDraftDirty] = useState(false);
  const [environmentId, setEnvironmentId] = useState("");
  const [startUrl, setStartUrl] = useState("");
  const [viewport, setViewport] = useState("1440x900");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [workflowName, setWorkflowName] = useState("Recorded workflow");
  const [workflowSlug, setWorkflowSlug] = useState("recorded-workflow");
  const [preview, setPreview] = useState<RecorderWorkflowPreview | null>(null);
  const [assertionPicking, setAssertionPicking] = useState(false);
  const [streamState, setStreamState] = useState<"disconnected" | "connecting" | "connected">(
    "disconnected",
  );

  const allowedOrigins = workspace.selectedApplication?.version.allowedDomains ?? [];
  const selectedEnvironment = workspace.environments.find((item) => item.id === environmentId);

  useEffect(() => {
    const firstEnvironment = workspace.environments[0];
    setEnvironmentId(firstEnvironment?.id ?? "");
    setStartUrl(firstEnvironment?.baseUrl ?? allowedOrigins[0] ?? "");
  }, [workspace.applicationId]); // Deliberately reset the recorder when the application changes.

  useEffect(() => {
    if (!selectedEnvironment) return;
    setStartUrl(selectedEnvironment.baseUrl);
  }, [selectedEnvironment]);

  useEffect(() => {
    if (!workspace.organizationId || !workspace.projectId || !workspace.applicationId) {
      setSession(null);
      return;
    }
    let current = true;
    api
      .listRecorderSessions(workspace.organizationId, workspace.projectId, workspace.applicationId)
      .then(({ items }) => {
        if (!current) return;
        setSession(items.find((item) => activeStatuses.has(item.status)) ?? items[0] ?? null);
      })
      .catch((cause: unknown) => current && setError(messageFrom(cause)));
    return () => {
      current = false;
    };
  }, [workspace.applicationId, workspace.organizationId, workspace.projectId]);

  useEffect(() => {
    if (!session || !workspace.organizationId || !workspace.projectId || !workspace.applicationId) {
      setSteps([]);
      setStepRevision(0);
      setDraftDirty(false);
      return;
    }
    let current = true;
    api
      .listRecordedSteps(
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
      )
      .then((draft) => {
        if (!current) return;
        setSteps(draft.items);
        setStepRevision(draft.revision);
        setDraftDirty(false);
      })
      .catch((cause: unknown) => current && setError(messageFrom(cause)));
    return () => {
      current = false;
    };
  }, [session?.id, workspace.applicationId, workspace.organizationId, workspace.projectId]);

  useEffect(() => {
    if (!session || !workspace.organizationId || !workspace.projectId || !workspace.applicationId) {
      setEvents([]);
      setStreamState("disconnected");
      return;
    }
    setEvents([]);
    setStreamState("connecting");
    const socket = new WebSocket(
      api.recorderEventSocketUrl(
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
      ),
    );
    socket.addEventListener("open", () => setStreamState("connected"));
    socket.addEventListener("close", () => setStreamState("disconnected"));
    socket.addEventListener("error", () => setStreamState("disconnected"));
    socket.addEventListener("message", (message) => {
      if (typeof message.data !== "string") return;
      const event = parseRecorderEvent(message.data);
      if (!event) return;
      setEvents((current) =>
        current.some((item) => item.sequence === event.sequence)
          ? current
          : [...current, event].sort((left, right) => left.sequence - right.sequence),
      );
      setSession((current) => (current ? applyEvent(current, event) : current));
      const recordedStep = event.step;
      if (recordedStep) {
        if (recordedStep.type.startsWith("assert")) setAssertionPicking(false);
        setPreview(null);
        setSteps((current) =>
          current.some((step) => step.id === recordedStep.id)
            ? current.map((step) => (step.id === recordedStep.id ? recordedStep : step))
            : [...current, recordedStep].sort((left, right) => left.sequence - right.sequence),
        );
      }
      const revision = eventRevision(event);
      if (revision !== null) setStepRevision((current) => Math.max(current, revision));
      if (event.type === "draft.updated") {
        setPreview(null);
        void api
          .listRecordedSteps(
            workspace.organizationId,
            workspace.projectId,
            workspace.applicationId,
            session.id,
          )
          .then((draft) => {
            setSteps(draft.items);
            setStepRevision(draft.revision);
            setDraftDirty(false);
          });
      }
    });
    return () => socket.close();
  }, [session?.id, workspace.applicationId, workspace.organizationId, workspace.projectId]);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!workspace.organizationId || !workspace.projectId || !workspace.applicationId) return;
    const [width, height] = viewport.split("x").map(Number);
    setBusy("start");
    setError("");
    try {
      const created = await api.createRecorderSession(
        workspace.actorId,
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        {
          ...(environmentId ? { environmentId } : {}),
          startUrl,
          viewport: { width: width ?? 1440, height: height ?? 900 },
        },
      );
      setSession(created);
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  async function command(name: "pause" | "resume" | "stop") {
    if (!session) return;
    setBusy(name);
    setError("");
    try {
      setSession(
        await api.recorderCommand(
          workspace.actorId,
          workspace.organizationId,
          workspace.projectId,
          workspace.applicationId,
          session.id,
          name,
        ),
      );
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  async function navigate(event: FormEvent) {
    event.preventDefault();
    if (!session) return;
    setBusy("navigate");
    setError("");
    try {
      setSession(
        await api.navigateRecorderSession(
          workspace.actorId,
          workspace.organizationId,
          workspace.projectId,
          workspace.applicationId,
          session.id,
          startUrl,
        ),
      );
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  function reset() {
    setSession(null);
    setEvents([]);
    setSteps([]);
    setStepRevision(0);
    setDraftDirty(false);
    setPreview(null);
    setAssertionPicking(false);
    setError("");
  }

  function changeSteps(next: RecordedStep[]) {
    setSteps(next.map((step, index) => ({ ...step, sequence: index + 1 })));
    setDraftDirty(true);
    setPreview(null);
  }

  async function setPicker(active: boolean) {
    if (!session) return;
    setBusy("assertion-picker");
    setError("");
    try {
      await api.recorderAssertionPicker(
        workspace.actorId,
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
        active,
      );
      setAssertionPicking(active);
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  async function previewWorkflow() {
    if (!session) return;
    const revision = draftDirty ? await saveDraft() : stepRevision;
    if (revision === null) return;
    setBusy("preview");
    setError("");
    try {
      setPreview(
        await api.previewRecorderWorkflow(
          workspace.actorId,
          workspace.organizationId,
          workspace.projectId,
          workspace.applicationId,
          session.id,
          revision,
        ),
      );
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  async function saveDraft(): Promise<number | null> {
    if (!session) return null;
    setBusy("save-draft");
    setError("");
    try {
      const draft = await api.updateRecordedSteps(
        workspace.actorId,
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
        { expectedRevision: stepRevision, steps },
      );
      setSteps(draft.items);
      setStepRevision(draft.revision);
      setDraftDirty(false);
      setSession((current) =>
        current
          ? { ...current, stepCount: draft.items.length, stepRevision: draft.revision }
          : current,
      );
      return draft.revision;
    } catch (cause) {
      setError(messageFrom(cause));
      return null;
    } finally {
      setBusy("");
    }
  }

  async function commitWorkflow() {
    if (!session) return;
    const revision = draftDirty ? await saveDraft() : stepRevision;
    if (revision === null) return;
    setBusy("commit");
    setError("");
    try {
      const workflow = await api.commitRecorderWorkflow(
        workspace.actorId,
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
        { expectedRevision: revision, name: workflowName, slug: workflowSlug },
      );
      setSession((current) =>
        current ? { ...current, committedWorkflowId: workflow.id } : current,
      );
      await workspace.refreshWorkflows();
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  async function captureAuthState() {
    if (!session || !workspace.applicationId) return;
    setBusy("auth-state");
    setError("");
    try {
      const captured = await api.captureRecorderAuthState(
        workspace.actorId,
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
      );
      localStorage.setItem(`autrilo:auth-state:${workspace.applicationId}`, captured.authState);
    } catch (cause) {
      setError(messageFrom(cause));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="recorder-page">
      <PageHeader
        eyebrow="Visual authoring"
        title="Live recorder"
        description="Operate a real browser while Autrilo builds a resilient, editable workflow alongside you."
        actions={
          <>
            <span className="recorder-beta">COMPLETE RECORDER · R7</span>
            <Button icon="workflow" onClick={onOpenWorkflows}>
              Workflow studio
            </Button>
          </>
        }
      />

      {error && (
        <div className="recorder-alert" role="alert">
          <Icon name="x" size={15} />
          <span>{error}</span>
          <button onClick={() => setError("")} type="button" aria-label="Dismiss error">
            <Icon name="x" size={13} />
          </button>
        </div>
      )}

      {!workspace.applicationId ? (
        <section className="surface">
          <EmptyState
            icon="apps"
            title="Select an application"
            description="Recorder sessions inherit the application’s registered domain boundary and environment configuration."
          />
        </section>
      ) : session ? (
        <RecorderWorkbench
          busy={busy}
          assertionPicking={assertionPicking}
          draftDirty={draftDirty}
          events={events}
          session={session}
          steps={steps}
          stepRevision={stepRevision}
          startUrl={startUrl}
          streamState={streamState}
          workflowName={workflowName}
          workflowSlug={workflowSlug}
          preview={preview}
          onCommit={commitWorkflow}
          onCaptureAuthState={captureAuthState}
          onPicker={setPicker}
          onPreview={previewWorkflow}
          onCommand={command}
          onDraftSave={saveDraft}
          onNavigate={navigate}
          onReset={reset}
          onStepsChange={changeSteps}
          onUrlChange={setStartUrl}
          onWorkflowNameChange={(value) => {
            setWorkflowName(value);
            setWorkflowSlug(slugify(value));
          }}
          onWorkflowSlugChange={setWorkflowSlug}
        />
      ) : (
        <LaunchRecorder
          allowedOrigins={allowedOrigins}
          busy={busy}
          environmentId={environmentId}
          startUrl={startUrl}
          viewport={viewport}
          onEnvironmentChange={setEnvironmentId}
          onStart={start}
          onUrlChange={setStartUrl}
          onViewportChange={setViewport}
        />
      )}
    </div>
  );
}

function LaunchRecorder(props: {
  allowedOrigins: string[];
  busy: string;
  environmentId: string;
  startUrl: string;
  viewport: string;
  onEnvironmentChange: (value: string) => void;
  onStart: (event: FormEvent) => void;
  onUrlChange: (value: string) => void;
  onViewportChange: (value: string) => void;
}) {
  const workspace = useWorkspace();
  return (
    <div className="recorder-launch-grid">
      <section className="surface recorder-launch-card">
        <div className="recorder-launch-card__hero">
          <span className="recorder-orbit">
            <Icon name="record" size={26} />
          </span>
          <div>
            <span>NEW RECORDING</span>
            <h2>Launch a clean browser session</h2>
            <p>
              Autrilo opens an isolated Chromium session inside the studio and converts your clicks,
              form input and selections into semantic, editable workflow steps.
            </p>
          </div>
        </div>
        <form className="recorder-launch-form" onSubmit={props.onStart}>
          <label className="field recorder-url-field">
            <span className="field__label">Starting URL</span>
            <div>
              <Icon name="browser" size={16} />
              <input
                required
                type="url"
                value={props.startUrl}
                onChange={(event) => props.onUrlChange(event.target.value)}
                placeholder="https://your-app.example"
              />
            </div>
            <small className="field__hint">Must match a registered application origin.</small>
          </label>
          <div className="form-grid">
            <label className="field">
              <span className="field__label">Environment</span>
              <select
                value={props.environmentId}
                onChange={(event) => props.onEnvironmentChange(event.target.value)}
              >
                <option value="">No environment</option>
                {workspace.environments.map((environment) => (
                  <option key={environment.id} value={environment.id}>
                    {environment.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Viewport</span>
              <select
                value={props.viewport}
                onChange={(event) => props.onViewportChange(event.target.value)}
              >
                <option value="1440x900">Desktop · 1440 × 900</option>
                <option value="1280x720">Laptop · 1280 × 720</option>
                <option value="390x844">Mobile · 390 × 844</option>
              </select>
            </label>
          </div>
          <button className="recorder-start-button" disabled={Boolean(props.busy)} type="submit">
            <span>
              <Icon name="record" size={17} />
            </span>
            <div>
              <strong>{props.busy === "start" ? "Launching browser…" : "Start recording"}</strong>
              <small>The browser will stream securely inside this workspace</small>
            </div>
            <Icon name="chevron" size={16} />
          </button>
        </form>
      </section>

      <aside className="surface recorder-boundary-card">
        <header>
          <span>
            <Icon name="settings" size={16} />
          </span>
          <div>
            <strong>Session boundary</strong>
            <small>Applied before browser launch</small>
          </div>
        </header>
        <dl>
          <div>
            <dt>Application</dt>
            <dd>{workspace.selectedApplication?.application.name}</dd>
          </div>
          <div>
            <dt>Isolation</dt>
            <dd>Fresh browser context</dd>
          </div>
          <div>
            <dt>Session TTL</dt>
            <dd>30 minutes</dd>
          </div>
        </dl>
        <span className="recorder-boundary-label">ALLOWED ORIGINS</span>
        <div className="origin-list">
          {props.allowedOrigins.map((origin) => (
            <code key={origin}>
              <i /> {origin}
            </code>
          ))}
        </div>
        <p>
          Navigation outside these origins is rejected and the recorder session is closed to protect
          the workspace boundary.
        </p>
      </aside>
    </div>
  );
}

function EmbeddedBrowser({ session, active }: { session: RecorderSession; active: boolean }) {
  const workspace = useWorkspace();
  const socketRef = useRef<WebSocket | null>(null);
  const [frame, setFrame] = useState("");
  const [liveState, setLiveState] = useState<"connecting" | "connected" | "disconnected">(
    "disconnected",
  );
  const [liveError, setLiveError] = useState("");
  const [inspectorActive, setInspectorActive] = useState(false);
  const [inspectedElement, setInspectedElement] = useState<{
    target: RecordedTarget;
    frame: RecordedFrame;
  } | null>(null);
  const interactive = session.status === "recording";

  useEffect(() => {
    if (
      !active ||
      session.browserMode !== "embedded-stream" ||
      !workspace.organizationId ||
      !workspace.projectId ||
      !workspace.applicationId
    ) {
      setLiveState("disconnected");
      return;
    }
    let current = true;
    setLiveState("connecting");
    setLiveError("");
    const socket = new WebSocket(
      api.recorderLiveSocketUrl(
        workspace.organizationId,
        workspace.projectId,
        workspace.applicationId,
        session.id,
      ),
    );
    socketRef.current = socket;
    socket.addEventListener("open", () => current && setLiveState("connected"));
    socket.addEventListener("message", (event) => {
      if (!current || typeof event.data !== "string") return;
      const message = parseRecorderLiveMessage(event.data);
      if (message?.type === "frame") {
        setFrame(`data:${message.mimeType};base64,${message.data}`);
      } else if (message?.type === "element") {
        setInspectedElement({ target: message.target, frame: message.frame });
      } else if (message?.type === "error") {
        setLiveError(message.message);
      }
    });
    socket.addEventListener("close", () => current && setLiveState("disconnected"));
    socket.addEventListener("error", () => current && setLiveError("Live browser connection lost"));
    return () => {
      current = false;
      setInspectorActive(false);
      setInspectedElement(null);
      socketRef.current = null;
      socket.close();
    };
  }, [
    active,
    session.browserMode,
    session.id,
    workspace.applicationId,
    workspace.organizationId,
    workspace.projectId,
  ]);

  function send(input: RecorderLiveInput) {
    const socket = socketRef.current;
    if (!interactive || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(input));
  }

  function pointerInput(
    event: ReactPointerEvent<HTMLDivElement> | ReactWheelEvent<HTMLDivElement>,
    action: "move" | "down" | "up" | "wheel",
  ): RecorderLiveInput {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(
      0,
      Math.min(
        session.viewport.width,
        ((event.clientX - bounds.left) / bounds.width) * session.viewport.width,
      ),
    );
    const y = Math.max(
      0,
      Math.min(
        session.viewport.height,
        ((event.clientY - bounds.top) / bounds.height) * session.viewport.height,
      ),
    );
    const pointer = "button" in event ? event.button : -1;
    return {
      type: "pointer",
      action,
      x,
      y,
      button: mouseButton(pointer),
      buttons: "buttons" in event ? event.buttons : 0,
      clickCount: action === "down" || action === "up" ? 1 : 0,
      deltaX: "deltaX" in event ? event.deltaX : 0,
      deltaY: "deltaY" in event ? event.deltaY : 0,
      modifiers: modifierMask(event),
    };
  }

  function keyInput(event: ReactKeyboardEvent<HTMLDivElement>, action: "down" | "up") {
    if (!interactive) return;
    event.preventDefault();
    send({
      type: "key",
      action,
      key: event.key,
      code: event.code,
      text: action === "down" && event.key.length === 1 ? event.key : "",
      modifiers: modifierMask(event),
      autoRepeat: event.repeat,
    });
  }

  function toggleInspector() {
    const active = !inspectorActive;
    setInspectorActive(active);
    if (!active) setInspectedElement(null);
    send({ type: "inspector", active });
  }

  return (
    <main className="recorder-browser-stage">
      <div className="browser-stage-chrome">
        <div className="browser-stage-controls">
          <button
            aria-label="Back"
            disabled={!interactive}
            onClick={() => send({ type: "browser", action: "back" })}
            type="button"
          >
            <Icon name="chevron" size={12} />
          </button>
          <button
            aria-label="Forward"
            disabled={!interactive}
            onClick={() => send({ type: "browser", action: "forward" })}
            type="button"
          >
            <Icon name="chevron" size={12} />
          </button>
          <button
            aria-label="Reload"
            disabled={!interactive}
            onClick={() => send({ type: "browser", action: "reload" })}
            type="button"
          >
            <Icon name="refresh" size={12} />
          </button>
        </div>
        <code>{session.currentUrl ?? "Launching browser…"}</code>
        <button
          className={`browser-inspector-toggle${inspectorActive ? " is-active" : ""}`}
          disabled={!interactive}
          onClick={toggleInspector}
          type="button"
        >
          <Icon name="search" size={11} /> Inspect
        </button>
        <i className={`live-view-state live-view-state--${liveState}`}>{liveState}</i>
      </div>
      <div className="browser-stage-body browser-stage-body--live">
        {active && session.browserMode === "embedded-stream" ? (
          <div
            aria-label="Interactive recorder browser"
            className={`live-browser-canvas${interactive ? " is-interactive" : " is-paused"}`}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => keyInput(event, "down")}
            onKeyUp={(event) => keyInput(event, "up")}
            onPaste={(event) => {
              event.preventDefault();
              const text = event.clipboardData.getData("text").slice(0, 1_000);
              if (text) send({ type: "text", text });
            }}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              send(pointerInput(event, "down"));
            }}
            onPointerMove={(event) => send(pointerInput(event, "move"))}
            onPointerUp={(event) => {
              event.preventDefault();
              send(pointerInput(event, "up"));
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onWheel={(event) => {
              event.preventDefault();
              send(pointerInput(event, "wheel"));
            }}
            role="application"
            style={{
              aspectRatio: `${session.viewport.width} / ${session.viewport.height}`,
              width: `min(100%, ${Math.round((680 * session.viewport.width) / session.viewport.height)}px)`,
            }}
            tabIndex={interactive ? 0 : -1}
          >
            {frame ? (
              <img alt="Live browser viewport" draggable={false} src={frame} />
            ) : (
              <div className="live-browser-loading">
                <Icon name="browser" size={26} />
                <strong>Connecting to browser…</strong>
                <small>The first secure viewport frame will appear here.</small>
              </div>
            )}
            {!interactive && <span className="live-browser-paused">Interaction paused</span>}
            {inspectorActive && inspectedElement && (
              <div className="live-element-inspector">
                <header>
                  <span>
                    {inspectedElement.target.fingerprint.tag}
                    {inspectedElement.target.fingerprint.role
                      ? ` · ${inspectedElement.target.fingerprint.role}`
                      : ""}
                  </span>
                  <i
                    className={`locator-confidence locator-confidence--${inspectedElement.target.confidence}`}
                  >
                    {inspectedElement.target.confidence}
                  </i>
                </header>
                <strong>
                  {inspectedElement.target.fingerprint.accessibleName ??
                    inspectedElement.target.fingerprint.text ??
                    "Unnamed element"}
                </strong>
                <code>{locatorLabel(inspectedElement.target.primary)}</code>
                {!inspectedElement.frame.isMainFrame && (
                  <small>Frame: {inspectedElement.frame.name || inspectedElement.frame.url}</small>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="live-browser-finished">
            <span className={`session-state session-state--${session.status}`}>
              <i /> {session.status}
            </span>
            <h2>Recorder session finished</h2>
            <p>
              {session.failure ?? "The browser context was closed and its resources were released."}
            </p>
          </div>
        )}
        {liveError && <span className="live-browser-error">{liveError}</span>}
      </div>
    </main>
  );
}

function mouseButton(button: number): "none" | "left" | "middle" | "right" | "back" | "forward" {
  return (["left", "middle", "right", "back", "forward"] as const)[button] ?? "none";
}

function modifierMask(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  );
}

function RecorderWorkbench(props: {
  assertionPicking: boolean;
  busy: string;
  draftDirty: boolean;
  events: RecorderEvent[];
  session: RecorderSession;
  steps: RecordedStep[];
  stepRevision: number;
  startUrl: string;
  streamState: string;
  workflowName: string;
  workflowSlug: string;
  preview: RecorderWorkflowPreview | null;
  onCommit: () => void;
  onCaptureAuthState: () => void;
  onPicker: (active: boolean) => void;
  onPreview: () => void;
  onCommand: (name: "pause" | "resume" | "stop") => void;
  onDraftSave: () => void;
  onNavigate: (event: FormEvent) => void;
  onReset: () => void;
  onStepsChange: (steps: RecordedStep[]) => void;
  onUrlChange: (value: string) => void;
  onWorkflowNameChange: (value: string) => void;
  onWorkflowSlugChange: (value: string) => void;
}) {
  const workspace = useWorkspace();
  const [selectedStepId, setSelectedStepId] = useState("");
  const [inspectorTab, setInspectorTab] = useState<"step" | "data">("step");
  const [datasetId, setDatasetId] = useState("");
  const [previewRowIndex, setPreviewRowIndex] = useState(0);
  const [columnName, setColumnName] = useState("");
  const [creatingDataset, setCreatingDataset] = useState(false);
  const [datasetName, setDatasetName] = useState("Recording data");
  const [datasetSlug, setDatasetSlug] = useState("recording-data");
  const [datasetJson, setDatasetJson] = useState(
    JSON.stringify({ schemaVersion: 1, rows: [{ query: "Playwright" }] }, null, 2),
  );
  const [datasetMessage, setDatasetMessage] = useState("");
  const [datasetError, setDatasetError] = useState("");
  const active = activeStatuses.has(props.session.status);
  const editable = !["starting", "recording", "stopping"].includes(props.session.status);
  const selectedStep = props.steps.find((step) => step.id === selectedStepId) ?? props.steps.at(-1);
  const selectedDataset = workspace.datasets.find((dataset) => dataset.id === datasetId);
  const columns = datasetColumns(selectedDataset?.draftDefinition);
  const previewRow = selectedDataset?.draftDefinition.rows[previewRowIndex];
  const bindings = collectDatasetBindings(props.steps);
  const bindingIssues = validateDatasetBindings(bindings, selectedDataset?.draftDefinition);
  const bindingBlocked = bindingIssues.length > 0;
  const bindableValue = bindableRecordedValue(selectedStep);
  const duration = useMemo(
    () => Math.max(0, Math.round((Date.now() - Date.parse(props.session.createdAt)) / 1000)),
    [props.session.createdAt, props.events.length],
  );

  useEffect(() => {
    if (!selectedStepId && props.steps.length > 0) {
      setSelectedStepId(props.steps.at(-1)?.id ?? "");
    }
  }, [props.steps, selectedStepId]);

  useEffect(() => {
    if (selectedDataset && previewRowIndex >= selectedDataset.draftDefinition.rows.length) {
      setPreviewRowIndex(Math.max(0, selectedDataset.draftDefinition.rows.length - 1));
    }
  }, [previewRowIndex, selectedDataset]);

  useEffect(() => {
    setColumnName(suggestedDatasetField(selectedStep));
  }, [selectedStep?.id]);

  function replaceSelected(next: RecordedStep) {
    props.onStepsChange(props.steps.map((step) => (step.id === next.id ? next : step)));
  }

  function moveSelected(direction: -1 | 1) {
    if (!selectedStep) return;
    const index = props.steps.findIndex((step) => step.id === selectedStep.id);
    const destination = index + direction;
    if (destination < 0 || destination >= props.steps.length) return;
    const next = [...props.steps];
    const [step] = next.splice(index, 1);
    if (!step) return;
    next.splice(destination, 0, step);
    props.onStepsChange(next);
  }

  function removeSelected() {
    if (!selectedStep || props.steps.length === 1) return;
    const index = props.steps.findIndex((step) => step.id === selectedStep.id);
    const next = props.steps.filter((step) => step.id !== selectedStep.id);
    props.onStepsChange(next);
    setSelectedStepId(next[Math.min(index, next.length - 1)]?.id ?? "");
  }

  function addAssertion() {
    if (!selectedStep?.target) return;
    const expected =
      selectedStep.target.fingerprint.text ??
      selectedStep.target.fingerprint.accessibleName ??
      "Expected text";
    const assertion: RecordedStep = {
      ...selectedStep,
      id: crypto.randomUUID(),
      sequence: selectedStep.sequence + 1,
      type: "assertText",
      description: `Assert text on ${selectedStep.description.replace(/^(Click|Fill) /, "")}`,
      value: null,
      assertion: { kind: "text", expected, match: "contains" },
      recordedAt: new Date().toISOString(),
    };
    const index = props.steps.findIndex((step) => step.id === selectedStep.id);
    const next = [...props.steps];
    next.splice(index + 1, 0, assertion);
    props.onStepsChange(next);
    setSelectedStepId(assertion.id);
  }

  function addSynchronization(type: "waitForTimeout" | "waitForLoadState" | "waitForUrl") {
    const anchor = selectedStep ?? props.steps.at(-1);
    if (!anchor) return;
    const values = {
      waitForTimeout: "1000",
      waitForLoadState: "networkidle",
      waitForUrl: props.session.currentUrl ?? anchor.url,
    } as const;
    const step: RecordedStep = {
      id: crypto.randomUUID(),
      sequence: anchor.sequence + 1,
      type,
      description:
        type === "waitForTimeout"
          ? "Wait for 1000 ms"
          : type === "waitForLoadState"
            ? "Wait for network idle"
            : "Wait for current URL",
      url: anchor.url,
      value: values[type],
      target: null,
      assertion: null,
      frame: anchor.frame,
      recordedAt: new Date().toISOString(),
    };
    const index = props.steps.findIndex((item) => item.id === anchor.id);
    const next = [...props.steps];
    next.splice(index + 1, 0, step);
    props.onStepsChange(next);
    setSelectedStepId(step.id);
  }

  function bindToColumn(path: string) {
    if (!selectedStep || !editable) return;
    replaceSelected(bindRecordedStep(selectedStep, path));
    setDatasetMessage(`Bound step ${selectedStep.sequence} to {{data.${path}}}.`);
    setDatasetError("");
  }

  async function createDataset() {
    setDatasetError("");
    try {
      const definition = datasetDefinitionSchema.parse(
        JSON.parse(datasetJson),
      ) as DatasetDefinition;
      const saved = await workspace.saveDataset({
        name: datasetName.trim(),
        slug: datasetSlug.trim(),
        definition,
      });
      if (!saved) return;
      setDatasetId(saved.id);
      setPreviewRowIndex(0);
      setCreatingDataset(false);
      setDatasetMessage(`Created ${saved.name}. Select a column to bind the captured value.`);
    } catch (cause) {
      setDatasetError(messageFrom(cause));
    }
  }

  async function addColumnAndBind() {
    if (!selectedDataset || !selectedStep || bindableValue === null) return;
    const field = columnName.trim();
    if (!datasetFieldPattern.test(field)) {
      setDatasetError(
        "Column names must start with a letter or underscore and use only letters, numbers, underscores or hyphens.",
      );
      return;
    }
    setDatasetError("");
    const capturedValue = isDataToken(bindableValue) ? "" : bindableValue;
    const definition = addDatasetColumn(
      selectedDataset.draftDefinition,
      field,
      previewRowIndex,
      capturedValue,
    );
    const saved = await workspace.saveDataset(
      { name: selectedDataset.name, slug: selectedDataset.slug, definition },
      selectedDataset,
    );
    if (!saved) return;
    bindToColumn(field);
    setDatasetMessage(`Added “${field}” and seeded preview row ${previewRowIndex + 1}.`);
  }

  return (
    <section className="recorder-workbench">
      <header className="recorder-toolbar">
        <div className="recorder-session-identity">
          <span className={`recording-pulse recording-pulse--${props.session.status}`} />
          <div>
            <strong>Untitled recording</strong>
            <small>
              {shortId(props.session.id)} · {props.session.viewport.width} ×{" "}
              {props.session.viewport.height}
            </small>
          </div>
        </div>
        <form className="recorder-address" onSubmit={props.onNavigate}>
          <Icon name="browser" size={15} />
          <input
            aria-label="Recorder browser URL"
            disabled={!active}
            type="url"
            value={props.startUrl}
            onChange={(event) => props.onUrlChange(event.target.value)}
          />
          <button disabled={!active || Boolean(props.busy)} type="submit" aria-label="Navigate">
            <Icon name="chevron" size={15} />
          </button>
        </form>
        <div className="recorder-controls">
          {props.session.status === "recording" && (
            <button
              className={`recorder-control${props.assertionPicking ? " recorder-control--commit" : ""}`}
              disabled={Boolean(props.busy)}
              onClick={() => props.onPicker(!props.assertionPicking)}
              type="button"
            >
              <Icon name="record" size={14} />
              {props.assertionPicking ? "Cancel picker" : "Pick assertion"}
            </button>
          )}
          <button
            className={`recorder-control${inspectorTab === "data" ? " recorder-control--commit" : ""}`}
            onClick={() => setInspectorTab("data")}
            type="button"
          >
            <Icon name="data" size={14} /> Data{bindings.length > 0 ? ` · ${bindings.length}` : ""}
          </button>
          <button
            className="recorder-control"
            disabled={!active || Boolean(props.busy)}
            onClick={props.onCaptureAuthState}
            type="button"
          >
            <Icon name="settings" size={14} />{" "}
            {props.busy === "auth-state" ? "Capturing…" : "Capture login"}
          </button>
          <button
            className="recorder-control"
            disabled={!editable || !props.draftDirty || Boolean(props.busy)}
            onClick={props.onDraftSave}
            type="button"
          >
            <Icon name="check" size={14} /> Save edits
          </button>
          {props.session.status === "recording" ? (
            <button
              className="recorder-control"
              disabled={Boolean(props.busy)}
              onClick={() => props.onCommand("pause")}
              type="button"
            >
              <Icon name="pause" size={15} /> Pause
            </button>
          ) : props.session.status === "paused" ? (
            <button
              className="recorder-control recorder-control--resume"
              disabled={Boolean(props.busy)}
              onClick={() => props.onCommand("resume")}
              type="button"
            >
              <Icon name="record" size={15} /> Resume
            </button>
          ) : null}
          {editable && (
            <button
              className="recorder-control"
              disabled={Boolean(props.busy) || props.steps.length === 0 || bindingBlocked}
              onClick={props.onPreview}
              type="button"
            >
              <Icon name="browser" size={14} /> Preview
            </button>
          )}
          {editable && (
            <button
              className="recorder-control recorder-control--commit"
              disabled={Boolean(props.busy) || props.steps.length === 0 || bindingBlocked}
              onClick={props.onCommit}
              type="button"
            >
              <Icon name="workflow" size={14} /> Create workflow
            </button>
          )}
          {active ? (
            <button
              className="recorder-control recorder-control--stop"
              disabled={Boolean(props.busy)}
              onClick={() => props.onCommand("stop")}
              type="button"
            >
              <Icon name="stop" size={14} /> Stop
            </button>
          ) : (
            <button
              className="recorder-control recorder-control--resume"
              onClick={props.onReset}
              type="button"
            >
              <Icon name="plus" size={14} /> New session
            </button>
          )}
        </div>
      </header>

      <div className="recorder-workspace">
        <aside className="recorder-timeline">
          <header>
            <div>
              <span>RECORDED TIMELINE</span>
              <strong>{props.session.stepCount}</strong>
            </div>
            <small>{duration}s</small>
          </header>
          <div className="recorder-event-list">
            {props.steps.map((step) => (
              <article
                className={`recorded-step-card recorded-step-card--${step.type}${selectedStep?.id === step.id ? " is-selected" : ""}`}
                key={step.id}
                onClick={() => setSelectedStepId(step.id)}
              >
                <header>
                  <span>{step.sequence}</span>
                  <strong>{step.type}</strong>
                  {step.target && (
                    <i
                      className={`locator-confidence locator-confidence--${step.target.confidence}`}
                    >
                      {step.target.confidence}
                    </i>
                  )}
                </header>
                <p>{step.description}</p>
                <code>{recordedStepLocator(step)}</code>
                {!step.frame.isMainFrame && (
                  <small>Frame: {step.frame.name || step.frame.url}</small>
                )}
              </article>
            ))}
            {props.steps.length === 0 && <p>Waiting for the first captured interaction…</p>}
          </div>
        </aside>

        <EmbeddedBrowser session={props.session} active={active} />

        <aside className="recorder-inspector">
          <header>
            <nav className="recorder-inspector-tabs" aria-label="Recorder inspector">
              <button
                className={inspectorTab === "step" ? "is-active" : ""}
                onClick={() => setInspectorTab("step")}
                type="button"
              >
                Step
              </button>
              <button
                className={inspectorTab === "data" ? "is-active" : ""}
                onClick={() => setInspectorTab("data")}
                type="button"
              >
                Data {bindings.length > 0 && <i>{bindings.length}</i>}
              </button>
            </nav>
            <Icon name={inspectorTab === "data" ? "data" : "settings"} size={16} />
          </header>
          {inspectorTab === "step" && selectedStep && (
            <section className="recorder-step-editor">
              <span className="inspector-caption">SELECTED STEP · {selectedStep.sequence}</span>
              {!editable && <p>Pause recording to edit the captured draft.</p>}
              <label className="field">
                <span className="field__label">Description</span>
                <input
                  disabled={!editable}
                  value={selectedStep.description}
                  onChange={(event) =>
                    replaceSelected({ ...selectedStep, description: event.target.value })
                  }
                />
              </label>
              {selectedStep.type === "goto" && (
                <label className="field">
                  <span className="field__label">URL</span>
                  <input
                    disabled={!editable}
                    value={selectedStep.url}
                    onChange={(event) =>
                      replaceSelected({ ...selectedStep, url: event.target.value })
                    }
                  />
                </label>
              )}
              {selectedStep.target && (
                <label className="field">
                  <span className="field__label">Primary locator</span>
                  <select
                    disabled={!editable}
                    value={JSON.stringify(selectedStep.target.primary)}
                    onChange={(event) => {
                      const candidate = selectedStep.target?.candidates.find(
                        (item) => JSON.stringify(item.locator) === event.target.value,
                      );
                      if (!candidate || !selectedStep.target) return;
                      replaceSelected({
                        ...selectedStep,
                        target: { ...selectedStep.target, primary: candidate.locator },
                      });
                    }}
                  >
                    {selectedStep.target.candidates.map((candidate) => (
                      <option
                        key={`${candidate.source}-${JSON.stringify(candidate.locator)}`}
                        value={JSON.stringify(candidate.locator)}
                      >
                        {candidate.source} · {candidate.score} · {locatorLabel(candidate.locator)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(selectedStep.type === "fill" || selectedStep.type === "selectOption") && (
                <label className="field">
                  <span className="field__label">Value</span>
                  <input
                    disabled={!editable}
                    value={selectedStep.value ?? ""}
                    onChange={(event) =>
                      replaceSelected({ ...selectedStep, value: event.target.value })
                    }
                  />
                </label>
              )}
              {(
                [
                  "press",
                  "scroll",
                  "uploadFile",
                  "waitForTimeout",
                  "waitForLoadState",
                  "waitForUrl",
                ] as RecordedStep["type"][]
              ).includes(selectedStep.type) && (
                <label className="field">
                  <span className="field__label">Recorded value</span>
                  <input
                    disabled={!editable}
                    value={selectedStep.value ?? ""}
                    onChange={(event) =>
                      replaceSelected({ ...selectedStep, value: event.target.value })
                    }
                  />
                </label>
              )}
              {selectedStep.type.startsWith("assert") && selectedStep.assertion && (
                <>
                  <label className="field">
                    <span className="field__label">Assertion type</span>
                    <select
                      disabled={!editable}
                      value={selectedStep.assertion.kind}
                      onChange={(event) => {
                        const kind = event.target.value as "text" | "visible" | "value";
                        replaceSelected({
                          ...selectedStep,
                          type:
                            kind === "visible"
                              ? "assertVisible"
                              : kind === "value"
                                ? "assertValue"
                                : "assertText",
                          assertion:
                            kind === "visible"
                              ? { kind, state: "visible" }
                              : {
                                  kind,
                                  expected:
                                    selectedStep.target?.fingerprint.text ?? "Expected value",
                                  match: "contains",
                                },
                        });
                      }}
                    >
                      <option value="text">Text content</option>
                      <option value="visible">Visibility</option>
                      <option value="value">Input value</option>
                    </select>
                  </label>
                  {selectedStep.assertion.kind === "visible" ? (
                    <label className="field">
                      <span className="field__label">Expected state</span>
                      <select
                        disabled={!editable}
                        value={selectedStep.assertion.state}
                        onChange={(event) =>
                          replaceSelected({
                            ...selectedStep,
                            assertion: {
                              kind: "visible",
                              state: event.target.value as "visible" | "hidden",
                            },
                          })
                        }
                      >
                        <option value="visible">Visible</option>
                        <option value="hidden">Hidden</option>
                      </select>
                    </label>
                  ) : (
                    <label className="field">
                      <span className="field__label">Expected value</span>
                      <textarea
                        disabled={!editable}
                        value={selectedStep.assertion.expected}
                        onChange={(event) => {
                          const assertion = selectedStep.assertion;
                          if (!assertion || assertion.kind === "visible") return;
                          replaceSelected({
                            ...selectedStep,
                            assertion: { ...assertion, expected: event.target.value },
                          });
                        }}
                      />
                    </label>
                  )}
                  {selectedStep.assertion.kind !== "visible" && (
                    <label className="field">
                      <span className="field__label">Match mode</span>
                      <select
                        disabled={!editable}
                        value={selectedStep.assertion.match}
                        onChange={(event) => {
                          const assertion = selectedStep.assertion;
                          if (!assertion || assertion.kind === "visible") return;
                          replaceSelected({
                            ...selectedStep,
                            assertion: {
                              ...assertion,
                              match: event.target.value as "contains" | "equals",
                            },
                          });
                        }}
                      >
                        <option value="contains">Contains</option>
                        <option value="equals">Equals</option>
                      </select>
                    </label>
                  )}
                </>
              )}
              <div className="recorder-step-actions">
                <button disabled={!editable} onClick={() => moveSelected(-1)} type="button">
                  <Icon name="arrowUp" size={13} />
                </button>
                <button disabled={!editable} onClick={() => moveSelected(1)} type="button">
                  <Icon name="arrowDown" size={13} />
                </button>
                <button
                  disabled={!editable || !selectedStep.target}
                  onClick={addAssertion}
                  type="button"
                >
                  + Assertion
                </button>
                <button
                  className="is-danger"
                  disabled={!editable || props.steps.length === 1}
                  onClick={removeSelected}
                  type="button"
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
              <div className="recorder-sync-controls">
                <span>Synchronization</span>
                <button
                  disabled={!editable}
                  onClick={() => addSynchronization("waitForTimeout")}
                  type="button"
                >
                  + Time
                </button>
                <button
                  disabled={!editable}
                  onClick={() => addSynchronization("waitForLoadState")}
                  type="button"
                >
                  + Page idle
                </button>
                <button
                  disabled={!editable}
                  onClick={() => addSynchronization("waitForUrl")}
                  type="button"
                >
                  + URL
                </button>
              </div>
            </section>
          )}
          {inspectorTab === "data" && (
            <section className="recorder-data-panel">
              <div className="recorder-data-heading">
                <div>
                  <span className="inspector-caption">TEST DATA</span>
                  <strong>Dataset bindings</strong>
                </div>
                <button onClick={() => setCreatingDataset((current) => !current)} type="button">
                  <Icon name="plus" size={12} /> New
                </button>
              </div>

              {creatingDataset ? (
                <div className="recorder-dataset-create">
                  <label className="field">
                    <span className="field__label">Dataset name</span>
                    <input
                      value={datasetName}
                      onChange={(event) => {
                        setDatasetName(event.target.value);
                        setDatasetSlug(slugify(event.target.value));
                      }}
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">Slug</span>
                    <input
                      value={datasetSlug}
                      onChange={(event) => setDatasetSlug(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">JSON definition</span>
                    <textarea
                      spellCheck={false}
                      value={datasetJson}
                      onChange={(event) => setDatasetJson(event.target.value)}
                    />
                  </label>
                  <div className="recorder-data-actions">
                    <button onClick={() => setCreatingDataset(false)} type="button">
                      Cancel
                    </button>
                    <button
                      className="is-primary"
                      disabled={Boolean(workspace.busy) || !workspace.projectId}
                      onClick={createDataset}
                      type="button"
                    >
                      Create dataset
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <label className="field">
                    <span className="field__label">Data source</span>
                    <select
                      value={datasetId}
                      onChange={(event) => {
                        setDatasetId(event.target.value);
                        setPreviewRowIndex(0);
                        setDatasetMessage("");
                        setDatasetError("");
                      }}
                    >
                      <option value="">No dataset selected</option>
                      {workspace.datasets.map((dataset) => (
                        <option key={dataset.id} value={dataset.id}>
                          {dataset.name} · {dataset.draftDefinition.rows.length} rows
                        </option>
                      ))}
                    </select>
                  </label>

                  {selectedDataset ? (
                    <>
                      <div className="recorder-dataset-summary">
                        <span>
                          <strong>{selectedDataset.draftDefinition.rows.length}</strong> rows
                        </span>
                        <span>
                          <strong>{columns.length}</strong> columns
                        </span>
                        <span>
                          {selectedDataset.currentVersion
                            ? `Published v${selectedDataset.currentVersion}`
                            : "Draft only"}
                        </span>
                      </div>
                      <div className="recorder-row-picker">
                        <label className="field">
                          <span className="field__label">Preview row</span>
                          <select
                            value={previewRowIndex}
                            onChange={(event) => setPreviewRowIndex(Number(event.target.value))}
                          >
                            {selectedDataset.draftDefinition.rows.map((_, index) => (
                              <option key={index} value={index}>
                                Row {index + 1}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          disabled={
                            Boolean(workspace.busy) ||
                            selectedDataset.draftDefinition.rows.length === 0
                          }
                          onClick={() => void workspace.publishDataset(selectedDataset)}
                          type="button"
                        >
                          Publish
                        </button>
                      </div>

                      <div className="recorder-data-columns">
                        <span className="field__label">Bind selected step</span>
                        {columns.length === 0 ? (
                          <p>Add the first column from the captured step below.</p>
                        ) : (
                          columns.map((column) => (
                            <button
                              disabled={!editable || bindableValue === null}
                              key={column}
                              onClick={() => bindToColumn(column)}
                              type="button"
                            >
                              <span>
                                <strong>{column}</strong>
                                <small>{datasetCellLabel(previewRow?.[column])}</small>
                              </span>
                              <code>{`{{data.${column}}}`}</code>
                            </button>
                          ))
                        )}
                      </div>

                      <div className="recorder-add-column">
                        <span className="field__label">Create column from captured value</span>
                        <div>
                          <input
                            disabled={!editable || bindableValue === null}
                            placeholder="column_name"
                            value={columnName}
                            onChange={(event) => setColumnName(event.target.value)}
                          />
                          <button
                            disabled={
                              !editable || bindableValue === null || Boolean(workspace.busy)
                            }
                            onClick={addColumnAndBind}
                            type="button"
                          >
                            Add + bind
                          </button>
                        </div>
                        <small>
                          {bindableValue === null
                            ? "Select a URL, input, selection, text assertion or value assertion."
                            : `Preview seed: ${isDataToken(bindableValue) ? "empty value" : bindableValue}`}
                        </small>
                      </div>
                    </>
                  ) : (
                    <div className="recorder-data-empty">
                      <Icon name="data" size={19} />
                      <strong>Select or create a dataset</strong>
                      <p>
                        Each published row becomes an independent test attempt when this workflow
                        runs.
                      </p>
                    </div>
                  )}
                </>
              )}

              {datasetError && <p className="recorder-data-message is-error">{datasetError}</p>}
              {datasetMessage && (
                <p className="recorder-data-message is-success">{datasetMessage}</p>
              )}

              <div className={`recorder-binding-health${bindingBlocked ? " has-errors" : ""}`}>
                <header>
                  <span>Binding health</span>
                  <strong>
                    {bindingBlocked
                      ? `${bindingIssues.length} issue${bindingIssues.length === 1 ? "" : "s"}`
                      : "Ready"}
                  </strong>
                </header>
                {bindings.length === 0 ? (
                  <p>No dataset variables are used yet.</p>
                ) : bindingBlocked ? (
                  <ul>
                    {bindingIssues.map((issue) => (
                      <li key={issue.path}>
                        <code>{`{{data.${issue.path}}}`}</code>
                        <span>
                          {!selectedDataset
                            ? "Select a dataset"
                            : issue.missingRows[0] === 0
                              ? "Dataset has no rows"
                              : `Missing in row${issue.missingRows.length === 1 ? "" : "s"} ${issue.missingRows.join(", ")}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul>
                    {bindings.map((binding) => (
                      <li key={binding}>
                        <code>{`{{data.${binding}}}`}</code>
                        <span>{datasetCellLabel(readDatasetPath(previewRow ?? {}, binding))}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
          <section>
            <span className="inspector-caption">CONNECTION</span>
            <dl>
              <div>
                <dt>Event stream</dt>
                <dd className={`stream-state stream-state--${props.streamState}`}>
                  <i /> {props.streamState}
                </dd>
              </div>
              <div>
                <dt>Browser mode</dt>
                <dd>
                  {props.session.browserMode === "embedded-stream"
                    ? "Embedded stream"
                    : "Local window"}
                </dd>
              </div>
              <div>
                <dt>Steps captured</dt>
                <dd>{props.steps.length}</dd>
              </div>
              <div>
                <dt>Draft revision</dt>
                <dd>{props.stepRevision}</dd>
              </div>
            </dl>
          </section>
          <section className="recorder-commit-panel">
            <span className="inspector-caption">WORKFLOW DRAFT</span>
            <label className="field">
              <span className="field__label">Name</span>
              <input
                disabled={!editable}
                value={props.workflowName}
                onChange={(event) => props.onWorkflowNameChange(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">Slug</span>
              <input
                disabled={!editable}
                value={props.workflowSlug}
                onChange={(event) => props.onWorkflowSlugChange(event.target.value)}
              />
            </label>
            <button
              disabled={!editable || Boolean(props.busy) || bindingBlocked}
              onClick={props.onPreview}
              type="button"
            >
              <Icon name="browser" size={14} /> Compile preview
            </button>
            {props.preview && (
              <div className="recorder-preview">
                <strong>Runnable workflow</strong>
                <span>{props.preview.summary.stepCount} steps</span>
                <span>{props.preview.summary.assertionCount} assertions</span>
                <span>{props.preview.summary.pageCount} pages</span>
                <span>{props.preview.summary.frameCount} frames</span>
                <ol>
                  {props.preview.definition.steps.map((step) => (
                    <li key={step.id}>
                      <code>{step.type}</code> {step.id}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <button
              disabled={!editable || Boolean(props.busy) || bindingBlocked}
              onClick={props.onCommit}
              type="button"
            >
              <Icon name="workflow" size={14} />
              {props.session.committedWorkflowId ? "Workflow created" : "Create workflow draft"}
            </button>
          </section>
          <section>
            <span className="inspector-caption">SESSION</span>
            <dl>
              <div>
                <dt>Created by</dt>
                <dd>{props.session.createdBy}</dd>
              </div>
              <div>
                <dt>Started</dt>
                <dd>{new Date(props.session.createdAt).toLocaleTimeString()}</dd>
              </div>
              <div>
                <dt>Expires</dt>
                <dd>{new Date(props.session.expiresAt).toLocaleTimeString()}</dd>
              </div>
            </dl>
          </section>
          <section className="recorder-security-note">
            <Icon name="check" size={15} />
            <div>
              <strong>Origin policy active</strong>
              <small>Navigation is restricted to registered application domains.</small>
            </div>
          </section>
        </aside>
      </div>
    </section>
  );
}

function applyEvent(session: RecorderSession, event: RecorderEvent): RecorderSession {
  const statusByEvent: Partial<Record<RecorderEvent["type"], RecorderSessionStatus>> = {
    "browser.ready": "recording",
    "recording.paused": "paused",
    "recording.resumed": "recording",
    "session.stopping": "stopping",
    "session.stopped": "stopped",
    "session.expired": "expired",
    "session.failed": "failed",
  };
  const url = typeof event.data.url === "string" ? event.data.url : undefined;
  const failure = typeof event.data.failure === "string" ? event.data.failure : undefined;
  const revision = eventRevision(event);
  const workflowId = typeof event.data.workflowId === "string" ? event.data.workflowId : undefined;
  const stepCount = event.step
    ? Math.max(session.stepCount, event.step.sequence)
    : session.stepCount;
  return {
    ...session,
    ...(statusByEvent[event.type] ? { status: statusByEvent[event.type] } : {}),
    ...(url ? { currentUrl: url } : {}),
    ...(failure ? { failure } : {}),
    ...(revision === null ? {} : { stepRevision: Math.max(session.stepRevision, revision) }),
    ...(workflowId ? { committedWorkflowId: workflowId } : {}),
    stepCount,
    updatedAt: event.timestamp,
  };
}

function recordedStepLocator(step: RecordedStep): string {
  if (step.type === "goto") return step.url;
  if (!step.target) return step.description;
  return locatorLabel(step.target.primary);
}

function locatorLabel(locator: Locator): string {
  if (locator.by === "role") {
    return locator.name ? `role=${locator.role} name=“${locator.name}”` : `role=${locator.role}`;
  }
  return `${locator.by}=“${locator.value}”`;
}

function suggestedDatasetField(step: RecordedStep | undefined): string {
  if (!step) return "value";
  if (step.type === "goto") return "url";
  if (step.type.startsWith("assert")) return "expected";
  const source =
    step.target?.fingerprint.accessibleName ??
    step.target?.fingerprint.attributes.name ??
    step.target?.fingerprint.attributes.id ??
    step.description;
  const field = source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[0-9]/, "_$&")
    .slice(0, 120);
  return field || "value";
}

function isDataToken(value: string): boolean {
  return /^\{\{data\.[a-zA-Z0-9_.-]+\}\}$/.test(value);
}

function eventRevision(event: RecorderEvent): number | null {
  const revision = event.data.revision;
  return typeof revision === "number" && Number.isInteger(revision) ? revision : null;
}

function messageFrom(cause: unknown): string {
  if (cause instanceof ApiClientError) return `${cause.message} · ${shortId(cause.requestId)}`;
  return cause instanceof Error ? cause.message : "Recorder operation failed";
}
