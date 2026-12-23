import type {
  Locator,
  RecordedStep,
  RecorderEvent,
  RecorderSession,
  RecorderSessionStatus,
  RecorderWorkflowPreview,
} from "@flits/contracts";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { api, ApiClientError, parseRecorderEvent } from "../../api.js";
import { Icon } from "../../components/Icon.js";
import { Button, EmptyState, PageHeader } from "../../components/Ui.js";
import { shortId, slugify } from "../../lib/format.js";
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
            ? current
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

  return (
    <div className="recorder-page">
      <PageHeader
        eyebrow="Visual authoring"
        title="Live recorder"
        description="Operate a real browser while Flits builds a resilient, editable workflow alongside you."
        actions={
          <>
            <span className="recorder-beta">VISUAL ASSERTIONS · R4</span>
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
  const [selectedStepId, setSelectedStepId] = useState("");
  const active = activeStatuses.has(props.session.status);
  const editable = !["starting", "recording", "stopping"].includes(props.session.status);
  const selectedStep = props.steps.find((step) => step.id === selectedStepId) ?? props.steps.at(-1);
  const duration = useMemo(
    () => Math.max(0, Math.round((Date.now() - Date.parse(props.session.createdAt)) / 1000)),
    [props.session.createdAt, props.events.length],
  );

  useEffect(() => {
    if (!selectedStepId && props.steps.length > 0) {
      setSelectedStepId(props.steps.at(-1)?.id ?? "");
    }
  }, [props.steps, selectedStepId]);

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
              disabled={Boolean(props.busy) || props.steps.length === 0}
              onClick={props.onPreview}
              type="button"
            >
              <Icon name="browser" size={14} /> Preview
            </button>
          )}
          {editable && (
            <button
              className="recorder-control recorder-control--commit"
              disabled={Boolean(props.busy) || props.steps.length === 0}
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
            <span>STEP INSPECTOR</span>
            <Icon name="settings" size={16} />
          </header>
          {selectedStep && (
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
                <dd>Local window</dd>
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
              disabled={!editable || Boolean(props.busy)}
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
              disabled={!editable || Boolean(props.busy)}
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

function eventRevision(event: RecorderEvent): number | null {
  const revision = event.data.revision;
  return typeof revision === "number" && Number.isInteger(revision) ? revision : null;
}

function messageFrom(cause: unknown): string {
  if (cause instanceof ApiClientError) return `${cause.message} · ${shortId(cause.requestId)}`;
  return cause instanceof Error ? cause.message : "Recorder operation failed";
}
