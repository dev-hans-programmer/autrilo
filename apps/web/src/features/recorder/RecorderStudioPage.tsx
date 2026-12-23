import type { RecorderEvent, RecorderSession, RecorderSessionStatus } from "@flits/contracts";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { api, ApiClientError, parseRecorderEvent } from "../../api.js";
import { Icon } from "../../components/Icon.js";
import { Button, EmptyState, PageHeader } from "../../components/Ui.js";
import { shortId } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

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
  const [environmentId, setEnvironmentId] = useState("");
  const [startUrl, setStartUrl] = useState("");
  const [viewport, setViewport] = useState("1440x900");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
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
    setError("");
  }

  return (
    <div className="recorder-page">
      <PageHeader
        eyebrow="Visual authoring"
        title="Live recorder"
        description="Operate a real browser while Flits builds a resilient, editable workflow alongside you."
        actions={
          <>
            <span className="recorder-beta">CAPTURE ENGINE · R2</span>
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
          events={events}
          session={session}
          startUrl={startUrl}
          streamState={streamState}
          onCommand={command}
          onNavigate={navigate}
          onReset={reset}
          onUrlChange={setStartUrl}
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
              Flits opens an isolated Chromium window and converts your clicks, form input and
              selections into semantic, editable workflow steps.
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
              <small>A separate controlled browser window will open</small>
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

function RecorderWorkbench(props: {
  busy: string;
  events: RecorderEvent[];
  session: RecorderSession;
  startUrl: string;
  streamState: string;
  onCommand: (name: "pause" | "resume" | "stop") => void;
  onNavigate: (event: FormEvent) => void;
  onReset: () => void;
  onUrlChange: (value: string) => void;
}) {
  const active = activeStatuses.has(props.session.status);
  const duration = useMemo(
    () => Math.max(0, Math.round((Date.now() - Date.parse(props.session.createdAt)) / 1000)),
    [props.session.createdAt, props.events.length],
  );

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
            {props.events.map((event) =>
              event.step ? (
                <article
                  className={`recorded-step-card recorded-step-card--${event.step.type}`}
                  key={event.sequence}
                >
                  <header>
                    <span>{event.step.sequence}</span>
                    <strong>{event.step.type}</strong>
                    {event.step.target && (
                      <i
                        className={`locator-confidence locator-confidence--${event.step.target.confidence}`}
                      >
                        {event.step.target.confidence}
                      </i>
                    )}
                  </header>
                  <p>{event.step.description}</p>
                  <code>{recordedStepLocator(event)}</code>
                  {!event.step.frame.isMainFrame && (
                    <small>Frame: {event.step.frame.name || event.step.frame.url}</small>
                  )}
                </article>
              ) : (
                <div className="recorder-event" key={event.sequence}>
                  <span>{event.sequence}</span>
                  <div>
                    <strong>{eventLabel(event)}</strong>
                    <small>{new Date(event.timestamp).toLocaleTimeString()}</small>
                  </div>
                  <i className={event.type === "session.failed" ? "is-error" : ""} />
                </div>
              ),
            )}
            {props.events.length === 0 && <p>Waiting for the recorder event stream…</p>}
          </div>
        </aside>

        <main className="recorder-browser-stage">
          <div className="browser-stage-chrome">
            <span />
            <span />
            <span />
            <code>{props.session.currentUrl ?? "Launching browser…"}</code>
          </div>
          <div className="browser-stage-body">
            <div className="browser-link-graphic">
              <span>
                <Icon name="browser" size={27} />
              </span>
              <i />
              <span>
                <Icon name="record" size={27} />
              </span>
            </div>
            <span className={`session-state session-state--${props.session.status}`}>
              <i /> {props.session.status}
            </span>
            <h2>{active ? "Controlled browser connected" : "Recorder session finished"}</h2>
            <p>
              {active
                ? "Continue in the Chromium window opened by Flits. Recorded interactions and their ranked semantic locators appear in the timeline in real time."
                : (props.session.failure ??
                  "The browser context was closed and its resources were released.")}
            </p>
            <div className="foundation-note">
              <Icon name="spark" size={16} />
              <div>
                <strong>Capture pipeline active</strong>
                <small>
                  Password values are redacted. Every target retains ranked locator candidates and
                  its page or frame context.
                </small>
              </div>
            </div>
          </div>
        </main>

        <aside className="recorder-inspector">
          <header>
            <span>SESSION INSPECTOR</span>
            <Icon name="settings" size={16} />
          </header>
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
                <dd>Local window</dd>
              </div>
              <div>
                <dt>Steps captured</dt>
                <dd>{props.session.stepCount}</dd>
              </div>
            </dl>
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
  const stepCount = event.step
    ? Math.max(session.stepCount, event.step.sequence)
    : session.stepCount;
  return {
    ...session,
    ...(statusByEvent[event.type] ? { status: statusByEvent[event.type] } : {}),
    ...(url ? { currentUrl: url } : {}),
    ...(failure ? { failure } : {}),
    stepCount,
    updatedAt: event.timestamp,
  };
}

function eventLabel(event: RecorderEvent): string {
  const labels: Record<RecorderEvent["type"], string> = {
    "session.created": "Session allocated",
    "browser.ready": "Browser ready",
    "browser.navigated": "Page navigated",
    "action.recorded": "Interaction captured",
    "recording.paused": "Recording paused",
    "recording.resumed": "Recording resumed",
    "session.stopping": "Closing browser",
    "session.stopped": "Session stopped",
    "session.expired": "Session expired",
    "session.failed": "Session failed",
  };
  return labels[event.type];
}

function recordedStepLocator(event: RecorderEvent): string {
  const step = event.step;
  if (!step) return "";
  if (step.type === "goto") return step.url;
  if (!step.target) return step.description;
  const locator = step.target.primary;
  if (locator.by === "role") {
    return locator.name ? `role=${locator.role} name=“${locator.name}”` : `role=${locator.role}`;
  }
  return `${locator.by}=“${locator.value}”`;
}

function messageFrom(cause: unknown): string {
  if (cause instanceof ApiClientError) return `${cause.message} · ${shortId(cause.requestId)}`;
  return cause instanceof Error ? cause.message : "Recorder operation failed";
}
