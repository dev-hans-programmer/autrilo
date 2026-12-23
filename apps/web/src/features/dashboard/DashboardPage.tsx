import { Button, EmptyState, Metric, PageHeader } from "../../components/Ui.js";
import { StatusBadge } from "../../components/StatusBadge.js";
import { formatDate, formatDuration, shortId } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";
import type { ProductPage } from "../../components/AppShell.js";

export function DashboardPage({ onNavigate }: { onNavigate: (page: ProductPage) => void }) {
  const workspace = useWorkspace();
  const completed = workspace.runs.filter((run) => run.finishedAt);
  const passed = completed.filter((run) => run.status === "succeeded").length;
  const durations = completed.flatMap((run) =>
    run.startedAt && run.finishedAt
      ? [new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()]
      : [],
  );
  const passRate = completed.length ? Math.round((passed / completed.length) * 100) : 0;
  const avg = durations.length
    ? durations.reduce((sum, value) => sum + value, 0) / durations.length
    : 0;

  return (
    <>
      <PageHeader
        eyebrow="Workspace overview"
        title={`Good day, ${workspace.actorId}`}
        description="Monitor automation health and continue building from where your team left off."
        actions={
          <Button icon="play" tone="primary" onClick={() => onNavigate("runs")}>
            Run workflow
          </Button>
        }
      />
      <section className="metrics-grid">
        <Metric
          icon="activity"
          label="Total runs"
          value={workspace.runs.length}
          detail={`${workspace.runs.filter((run) => run.status === "running").length} currently running`}
        />
        <Metric
          icon="check"
          label="Pass rate"
          value={`${passRate}%`}
          detail={`${passed} successful executions`}
        />
        <Metric
          icon="clock"
          label="Average duration"
          value={avg ? formatDuration(avg) : "—"}
          detail="Completed runs in this project"
        />
        <Metric
          icon="workflow"
          label="Published workflows"
          value={workspace.workflows.filter((item) => item.currentVersion).length}
          detail={`${workspace.workflows.length} total drafts`}
        />
      </section>
      <div className="dashboard-grid">
        <section className="surface recent-runs">
          <header className="surface-header">
            <div>
              <h2>Recent runs</h2>
              <p>Latest execution activity across this project</p>
            </div>
            <Button tone="ghost" onClick={() => onNavigate("runs")}>
              View all
            </Button>
          </header>
          {workspace.runs.length === 0 ? (
            <EmptyState
              icon="activity"
              title="No runs yet"
              description="Publish a workflow and trigger its first execution."
              action={
                <Button tone="primary" onClick={() => onNavigate("workflows")}>
                  Create workflow
                </Button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Workflow</th>
                    <th>Status</th>
                    <th>Started</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.runs.slice(0, 6).map((run) => {
                    const workflow = workspace.workflows.find((item) => item.id === run.workflowId);
                    const duration =
                      run.startedAt && run.finishedAt
                        ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()
                        : null;
                    return (
                      <tr key={run.id} onClick={() => onNavigate("runs")}>
                        <td>
                          <code>{shortId(run.id)}</code>
                        </td>
                        <td>
                          <strong>{workflow?.name ?? "Unknown workflow"}</strong>
                          <small>Version {run.workflowVersion}</small>
                        </td>
                        <td>
                          <StatusBadge status={run.status} />
                        </td>
                        <td>{formatDate(run.startedAt ?? run.createdAt)}</td>
                        <td>{duration === null ? "—" : formatDuration(duration)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <aside className="surface getting-started">
          <header className="surface-header">
            <div>
              <h2>Launch checklist</h2>
              <p>Prepare a runnable automation</p>
            </div>
          </header>
          <Checklist
            done={workspace.applications.length > 0}
            label="Register an application"
            onClick={() => onNavigate("applications")}
          />
          <Checklist
            done={workspace.environments.length > 0}
            label="Configure an environment"
            onClick={() => onNavigate("applications")}
          />
          <Checklist
            done={workspace.workflows.some((item) => item.currentVersion)}
            label="Publish a workflow"
            onClick={() => onNavigate("workflows")}
          />
          <Checklist
            done={workspace.datasets.some((item) => item.currentVersion)}
            label="Publish test data"
            onClick={() => onNavigate("datasets")}
            optional
          />
          <Checklist
            done={workspace.runs.length > 0}
            label="Trigger the first run"
            onClick={() => onNavigate("runs")}
          />
        </aside>
      </div>
    </>
  );
}

function Checklist(props: {
  done: boolean;
  label: string;
  onClick: () => void;
  optional?: boolean;
}) {
  return (
    <button className="checklist-item" onClick={props.onClick} type="button">
      <i className={props.done ? "is-done" : ""}>{props.done ? "✓" : ""}</i>
      <span>
        {props.label}
        {props.optional && <small>Optional</small>}
      </span>
      <b>›</b>
    </button>
  );
}
