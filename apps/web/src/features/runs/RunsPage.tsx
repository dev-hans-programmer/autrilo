import type { BrowserEngine, Run, RunConfiguration, RunExecutionDetails } from "@autrilo/contracts";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { api } from "../../api.js";
import { Icon } from "../../components/Icon.js";
import { StatusBadge } from "../../components/StatusBadge.js";
import { Button, EmptyState, Field, Modal, PageHeader } from "../../components/Ui.js";
import { formatBytes, formatDate, formatDuration, shortId } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

const terminal = new Set<Run["status"]>(["succeeded", "failed", "cancelled"]);

export function RunsPage() {
  const workspace = useWorkspace();
  const [selectedId, setSelectedId] = useState("");
  const [execution, setExecution] = useState<RunExecutionDetails | null>(null);
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState({
    environmentId: "",
    workflowId: "",
    datasetId: "",
    browser: "chromium" as BrowserEngine,
    authState: undefined as string | undefined,
  });
  const [configurationName, setConfigurationName] = useState("Default run");
  const [configurations, setConfigurations] = useState<RunConfiguration[]>([]);
  const selected = workspace.runs.find((run) => run.id === selectedId);

  useEffect(() => {
    if (!selectedId && workspace.runs[0]) setSelectedId(workspace.runs[0].id);
  }, [selectedId, workspace.runs]);

  useEffect(() => {
    if (!selectedId || !workspace.organizationId || !workspace.projectId) {
      setExecution(null);
      return;
    }
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const details = await api.getRunExecution(
          workspace.organizationId,
          workspace.projectId,
          selectedId,
        );
        if (!active) return;
        setExecution(details);
        if (!terminal.has(details.status)) {
          timer = window.setTimeout(load, 2000);
          await workspace.refreshRuns();
        }
      } catch {
        if (active) timer = window.setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [selectedId, workspace.organizationId, workspace.projectId, workspace.refreshRuns]);

  useEffect(() => {
    setForm((current) => ({
      ...current,
      environmentId: workspace.environments.some((item) => item.id === current.environmentId)
        ? current.environmentId
        : (workspace.environments[0]?.id ?? ""),
      workflowId: workspace.workflows.some(
        (item) => item.id === current.workflowId && item.currentVersion,
      )
        ? current.workflowId
        : (workspace.workflows.find((item) => item.currentVersion)?.id ?? ""),
      datasetId: workspace.datasets.some(
        (item) => item.id === current.datasetId && item.currentVersion,
      )
        ? current.datasetId
        : "",
    }));
  }, [workspace.datasets, workspace.environments, workspace.workflows]);

  useEffect(() => {
    if (!workspace.applicationId || !workspace.organizationId || !workspace.projectId) return;
    let active = true;
    void api
      .listRunConfigurations(workspace.organizationId, workspace.projectId, workspace.applicationId)
      .then(({ items }) => active && setConfigurations(items));
    setForm((current) => ({
      ...current,
      authState: localStorage.getItem(`autrilo:auth-state:${workspace.applicationId}`) ?? undefined,
    }));
    return () => {
      active = false;
    };
  }, [workspace.applicationId, workspace.organizationId, workspace.projectId]);

  const filtered = useMemo(
    () =>
      workspace.runs.filter((run) => {
        const workflow = workspace.workflows.find((item) => item.id === run.workflowId);
        return (
          (status === "all" || run.status === status) &&
          (!query ||
            run.id.includes(query) ||
            workflow?.name.toLowerCase().includes(query.toLowerCase()))
        );
      }),
    [query, status, workspace.runs, workspace.workflows],
  );

  async function trigger(event: FormEvent) {
    event.preventDefault();
    const workflow = workspace.workflows.find((item) => item.id === form.workflowId);
    const dataset = workspace.datasets.find((item) => item.id === form.datasetId);
    if (!workflow?.currentVersion) return;
    const creation = await workspace.triggerRun({
      applicationId: workspace.applicationId,
      environmentId: form.environmentId,
      workflowId: workflow.id,
      workflowVersion: workflow.currentVersion,
      browser: form.browser,
      ...(form.authState ? { authState: form.authState } : {}),
      ...(dataset?.currentVersion
        ? { dataset: { datasetId: dataset.id, version: dataset.currentVersion } }
        : {}),
    });
    if (creation) {
      setSelectedId(creation.run.id);
      setExecution(null);
      setAttemptIndex(0);
      setTriggerOpen(false);
    }
  }

  async function saveConfiguration() {
    if (
      !workspace.applicationId ||
      !form.environmentId ||
      !form.workflowId ||
      !configurationName.trim()
    )
      return;
    const configuration = await api.saveRunConfiguration(
      workspace.actorId,
      workspace.organizationId,
      workspace.projectId,
      {
        applicationId: workspace.applicationId,
        name: configurationName.trim(),
        environmentId: form.environmentId,
        workflowId: form.workflowId,
        ...(form.datasetId ? { datasetId: form.datasetId } : {}),
        browser: form.browser,
        ...(form.authState ? { authState: form.authState } : {}),
      },
    );
    const next = [
      ...configurations.filter((item) => item.name !== configuration.name),
      configuration,
    ];
    setConfigurations(next);
  }

  return (
    <>
      <PageHeader
        eyebrow="Execution center"
        title="Runs & reports"
        description="Trigger browser automation and inspect every attempt, step, output, and failure."
        actions={
          <>
            <Button icon="refresh" onClick={workspace.refreshRuns}>
              Refresh
            </Button>
            <Button
              icon="play"
              tone="primary"
              disabled={!workspace.applicationId}
              onClick={() => setTriggerOpen(true)}
            >
              New run
            </Button>
          </>
        }
      />
      <div className="run-filters">
        <label>
          <Icon name="search" size={15} />
          <input
            placeholder="Search run ID or workflow"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="all">All statuses</option>
          <option value="running">Running</option>
          <option value="succeeded">Succeeded</option>
          <option value="failed">Failed</option>
          <option value="queued">Queued</option>
          <option value="pending">Pending</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <span>{filtered.length} runs</span>
      </div>
      {workspace.runs.length === 0 ? (
        <section className="surface">
          <EmptyState
            icon="activity"
            title="No executions yet"
            description="Publish a workflow and create a run to see step-level reporting here."
            action={
              <Button icon="play" tone="primary" onClick={() => setTriggerOpen(true)}>
                Create run
              </Button>
            }
          />
        </section>
      ) : (
        <div className="runs-workbench">
          <aside className="run-list">
            <div className="run-list__head">
              <span>RUN HISTORY</span>
              <small>Newest first</small>
            </div>
            {filtered.map((run) => {
              const workflow = workspace.workflows.find((item) => item.id === run.workflowId);
              return (
                <button
                  className={run.id === selectedId ? "run-row is-active" : "run-row"}
                  key={run.id}
                  onClick={() => {
                    setSelectedId(run.id);
                    setAttemptIndex(0);
                  }}
                  type="button"
                >
                  <div>
                    <strong>{workflow?.name ?? "Workflow run"}</strong>
                    <StatusBadge status={run.status} />
                  </div>
                  <span>
                    <code>{shortId(run.id)}</code> · v{run.workflowVersion}
                  </span>
                  <small>{formatDate(run.createdAt)}</small>
                </button>
              );
            })}
          </aside>
          <main className="run-report">
            {selected ? (
              <Report
                run={selected}
                execution={execution}
                attemptIndex={attemptIndex}
                setAttemptIndex={setAttemptIndex}
              />
            ) : (
              <EmptyState
                icon="activity"
                title="Select a run"
                description="Choose an execution to inspect its report."
              />
            )}
          </main>
        </div>
      )}
      {triggerOpen && (
        <Modal
          title="Create a new run"
          description="Execute one immutable workflow version against an environment."
          onClose={() => setTriggerOpen(false)}
        >
          <form className="modal-form" onSubmit={trigger}>
            {configurations.length > 0 && (
              <Field label="Saved configuration">
                <select
                  defaultValue=""
                  onChange={(event) => {
                    const configuration = configurations.find(
                      (item) => item.id === event.target.value,
                    );
                    if (configuration) {
                      setConfigurationName(configuration.name);
                      setForm({
                        environmentId: configuration.environmentId,
                        workflowId: configuration.workflowId,
                        datasetId: configuration.datasetId ?? "",
                        browser: configuration.browser,
                        authState: configuration.authState ?? undefined,
                      });
                    }
                  }}
                >
                  <option value="">Choose a saved configuration</option>
                  {configurations.map((configuration) => (
                    <option key={configuration.id} value={configuration.id}>
                      {configuration.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="run-readiness">
              <Readiness ready={workspace.environments.length > 0} text="Environment configured" />
              <Readiness
                ready={workspace.workflows.some((item) => item.currentVersion)}
                text="Workflow published"
              />
              <Readiness
                ready={workspace.apiState === "available"}
                text="Control plane available"
              />
            </div>
            <Field label="Environment">
              <select
                required
                value={form.environmentId}
                onChange={(event) => setForm({ ...form, environmentId: event.target.value })}
              >
                <option value="">Select environment</option>
                {workspace.environments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.baseUrl}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Published workflow">
              <select
                required
                value={form.workflowId}
                onChange={(event) => setForm({ ...form, workflowId: event.target.value })}
              >
                <option value="">Select workflow</option>
                {workspace.workflows
                  .filter((item) => item.currentVersion)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · v{item.currentVersion}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Dataset" hint="Optional. Each row creates an execution case.">
              <select
                value={form.datasetId}
                onChange={(event) => setForm({ ...form, datasetId: event.target.value })}
              >
                <option value="">No dataset</option>
                {workspace.datasets
                  .filter((item) => item.currentVersion)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · v{item.currentVersion} · {item.draftDefinition.rows.length} rows
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Browser">
              <select
                value={form.browser}
                onChange={(event) =>
                  setForm({ ...form, browser: event.target.value as BrowserEngine })
                }
              >
                <option value="chromium">Chromium</option>
                <option value="firefox">Firefox</option>
                <option value="webkit">WebKit</option>
              </select>
            </Field>
            <label className="checkbox-row">
              <input
                checked={Boolean(form.authState)}
                type="checkbox"
                onChange={(event) =>
                  setForm({
                    ...form,
                    authState:
                      event.target.checked && workspace.applicationId
                        ? (localStorage.getItem(`autrilo:auth-state:${workspace.applicationId}`) ??
                          undefined)
                        : undefined,
                  })
                }
              />
              Reuse authentication captured by Live recorder
            </label>
            <Field
              label="Configuration name"
              hint="Saves this workflow, dataset, environment and browser combination."
            >
              <div className="run-configuration-save">
                <input
                  value={configurationName}
                  onChange={(event) => setConfigurationName(event.target.value)}
                />
                <Button type="button" onClick={saveConfiguration}>
                  Save configuration
                </Button>
              </div>
            </Field>
            <div className="modal-actions">
              <Button onClick={() => setTriggerOpen(false)}>Cancel</Button>
              <Button
                disabled={!form.environmentId || !form.workflowId || Boolean(workspace.busy)}
                icon="play"
                tone="primary"
                type="submit"
              >
                Queue run
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function Report({
  run,
  execution,
  attemptIndex,
  setAttemptIndex,
}: {
  run: Run;
  execution: RunExecutionDetails | null;
  attemptIndex: number;
  setAttemptIndex: (value: number) => void;
}) {
  const workspace = useWorkspace();
  const [preview, setPreview] = useState<
    RunExecutionDetails["attempts"][number]["artifacts"][number] | null
  >(null);
  const workflow = workspace.workflows.find((item) => item.id === run.workflowId);
  const environment = workspace.environments.find((item) => item.id === run.environmentId);
  const attempt = execution?.attempts[attemptIndex];
  const allSteps = execution?.attempts.flatMap((item) => item.steps) ?? [];
  const duration =
    run.startedAt && run.finishedAt
      ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
      : null;
  const succeeded = allSteps.filter((item) => item.status === "succeeded").length;
  return (
    <>
      <header className="report-header">
        <div>
          <div className="report-title">
            <h2>{workflow?.name ?? "Workflow run"}</h2>
            <StatusBadge status={run.status} />
          </div>
          <p>
            Run <code>{run.id}</code>
          </p>
        </div>
        <Button icon="refresh" tone="ghost" onClick={workspace.refreshRuns}>
          Refresh report
        </Button>
      </header>
      <section className="report-metrics">
        <article>
          <span>Duration</span>
          <strong>
            {duration === null
              ? run.status === "running"
                ? "In progress"
                : "—"
              : formatDuration(duration)}
          </strong>
          <small>
            {run.startedAt ? `Started ${formatDate(run.startedAt)}` : "Waiting for worker"}
          </small>
        </article>
        <article>
          <span>Step results</span>
          <strong>
            {succeeded}/{allSteps.length || "—"}
          </strong>
          <small>{allSteps.filter((item) => item.status === "failed").length} failed steps</small>
        </article>
        <article>
          <span>Attempts</span>
          <strong>{execution?.attempts.length ?? "—"}</strong>
          <small>{run.datasetId ? "Dataset-driven cases" : "Single case"}</small>
        </article>
        <article>
          <span>Environment</span>
          <strong>{environment?.name ?? shortId(run.environmentId)}</strong>
          <small>{environment?.baseUrl ?? "Configured target"}</small>
        </article>
      </section>
      {!execution ? (
        <div className="report-loading">
          <span className="spinner" />
          <strong>Loading execution telemetry…</strong>
          <small>Step results appear as the worker reports them.</small>
        </div>
      ) : execution.attempts.length === 0 ? (
        <div className="report-loading">
          <span className="spinner" />
          <strong>
            {terminal.has(run.status) ? "No attempt data was recorded" : "Waiting for a worker…"}
          </strong>
          <small>The run is {run.status}.</small>
        </div>
      ) : (
        <>
          <div className="attempt-tabs">
            {execution.attempts.map((item, index) => (
              <button
                className={attemptIndex === index ? "is-active" : ""}
                key={item.id}
                onClick={() => setAttemptIndex(index)}
                type="button"
              >
                <span>Case {item.caseIndex + 1}</span>
                <StatusBadge status={item.status === "running" ? "running" : item.status} />
              </button>
            ))}
          </div>
          {attempt && (
            <div className="report-body">
              <section className="step-timeline">
                <header>
                  <div>
                    <h3>Step timeline</h3>
                    <p>
                      Attempt {attempt.attemptNumber} · worker {attempt.workerId}
                    </p>
                  </div>
                  <span>{formatDate(attempt.startedAt)}</span>
                </header>
                {attempt.steps.map((step, index) => (
                  <article className={`timeline-step timeline-step--${step.status}`} key={step.id}>
                    <div className="timeline-rail">
                      <i>{step.status === "succeeded" ? "✓" : "×"}</i>
                      {index < attempt.steps.length - 1 && <span />}
                    </div>
                    <div className="timeline-card">
                      <header>
                        <div>
                          <span>STEP {step.stepIndex + 1}</span>
                          <strong>{step.stepId}</strong>
                          <small>{step.stepType}</small>
                        </div>
                        <time>{formatDuration(step.durationMs)}</time>
                      </header>
                      {step.output && (
                        <div className="step-output">
                          <span>Output</span>
                          <code>{step.output}</code>
                        </div>
                      )}
                      {step.errorMessage && (
                        <div className="step-error">
                          <strong>{step.errorCode ?? "STEP_FAILED"}</strong>
                          <p>{step.errorMessage}</p>
                        </div>
                      )}
                      <StepEvidence
                        artifacts={attempt.artifacts.filter(
                          (artifact) => artifact.stepId === step.stepId,
                        )}
                        onPreview={setPreview}
                        run={run}
                      />
                    </div>
                  </article>
                ))}
              </section>
              <aside className="report-sidebar">
                <ReportPanel title="Attempt details">
                  <dl>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <StatusBadge
                          status={attempt.status === "running" ? "running" : attempt.status}
                        />
                      </dd>
                    </div>
                    <div>
                      <dt>Case index</dt>
                      <dd>{attempt.caseIndex}</dd>
                    </div>
                    <div>
                      <dt>Dataset row</dt>
                      <dd>{attempt.datasetRowIndex ?? "None"}</dd>
                    </div>
                    <div>
                      <dt>Started</dt>
                      <dd>{formatDate(attempt.startedAt)}</dd>
                    </div>
                    <div>
                      <dt>Finished</dt>
                      <dd>{formatDate(attempt.finishedAt)}</dd>
                    </div>
                  </dl>
                </ReportPanel>
                <ReportPanel title={`Outputs · ${Object.keys(attempt.outputs).length}`}>
                  {Object.keys(attempt.outputs).length ? (
                    <div className="output-list">
                      {Object.entries(attempt.outputs).map(([key, value]) => (
                        <div key={key}>
                          <span>{key}</span>
                          <code>{value}</code>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No values extracted in this attempt.</p>
                  )}
                </ReportPanel>
                <ReportPanel title={`Evidence · ${attempt.artifacts.length}`}>
                  {attempt.artifacts.length ? (
                    <div className="artifact-list">
                      {attempt.artifacts.map((artifact) => (
                        <button
                          key={artifact.id}
                          onClick={() => {
                            const url = api.artifactContentUrl(
                              workspace.organizationId,
                              workspace.projectId,
                              run.id,
                              artifact.id,
                            );
                            if (artifact.kind === "download") window.location.assign(url);
                            else setPreview(artifact);
                          }}
                          type="button"
                        >
                          {artifact.kind === "screenshot" ? (
                            <img
                              alt=""
                              loading="lazy"
                              src={api.artifactContentUrl(
                                workspace.organizationId,
                                workspace.projectId,
                                run.id,
                                artifact.id,
                              )}
                            />
                          ) : (
                            <span className="artifact-file-icon">
                              <Icon name="external" size={16} />
                            </span>
                          )}
                          <div>
                            <strong>{artifact.name}</strong>
                            <small>
                              {formatBytes(artifact.byteSize)} · {artifact.contentType}
                            </small>
                            <code>{shortId(artifact.checksum)}</code>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No screenshots captured.</p>
                  )}
                </ReportPanel>
              </aside>
            </div>
          )}
        </>
      )}
      {preview && (
        <Modal
          description={`Step ${preview.stepId ?? "run evidence"} · ${formatBytes(preview.byteSize)}`}
          onClose={() => setPreview(null)}
          title={preview.name}
        >
          <div className="evidence-preview">
            {preview.kind === "screenshot" ? (
              <img
                alt={preview.name}
                src={api.artifactContentUrl(
                  workspace.organizationId,
                  workspace.projectId,
                  run.id,
                  preview.id,
                )}
              />
            ) : (
              <a
                href={api.artifactContentUrl(
                  workspace.organizationId,
                  workspace.projectId,
                  run.id,
                  preview.id,
                )}
              >
                Download {preview.name}
              </a>
            )}
            <footer>
              <code>SHA-256 {preview.checksum}</code>
              <span>{preview.contentType}</span>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}

function StepEvidence({
  artifacts,
  onPreview,
  run,
}: {
  artifacts: RunExecutionDetails["attempts"][number]["artifacts"];
  onPreview: (artifact: RunExecutionDetails["attempts"][number]["artifacts"][number]) => void;
  run: Run;
}) {
  const workspace = useWorkspace();
  if (artifacts.length === 0) return null;
  return (
    <div className="step-evidence">
      {artifacts.map((artifact) => (
        <button
          aria-label={`${artifact.kind === "download" ? "Download" : "Preview"} ${artifact.name}`}
          key={artifact.id}
          onClick={() => {
            if (artifact.kind === "download")
              window.location.assign(
                api.artifactContentUrl(
                  workspace.organizationId,
                  workspace.projectId,
                  run.id,
                  artifact.id,
                ),
              );
            else onPreview(artifact);
          }}
          type="button"
        >
          {artifact.kind === "screenshot" ? (
            <img
              alt={`${artifact.stepId ?? "Run"} screenshot`}
              loading="lazy"
              src={api.artifactContentUrl(
                workspace.organizationId,
                workspace.projectId,
                run.id,
                artifact.id,
              )}
            />
          ) : (
            <span className="artifact-file-icon">
              <Icon name="external" size={16} />
            </span>
          )}
          <span>
            <Icon name="external" size={11} />
            {artifact.name}
          </span>
        </button>
      ))}
    </div>
  );
}

function ReportPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="report-panel">
      <header>
        <h3>{title}</h3>
      </header>
      {children}
    </section>
  );
}
function Readiness({ ready, text }: { ready: boolean; text: string }) {
  return (
    <span className={ready ? "is-ready" : ""}>
      <i>{ready ? "✓" : "!"}</i>
      {text}
    </span>
  );
}
