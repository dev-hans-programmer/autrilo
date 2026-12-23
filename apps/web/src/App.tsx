import type {
  ApplicationRegistration,
  CreateDatasetRequest,
  CreateWorkflowRequest,
  Dataset,
  Environment,
  Organization,
  Project,
  Run,
  RunExecutionDetails,
  Workflow,
} from "@flits/contracts";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import { api, ApiClientError, type ApiObservation } from "./api.js";
import { youtubeDataset, youtubeWorkflow } from "./templates.js";

type ApiState = "checking" | "available" | "unavailable";
type View = "workspace" | "author" | "runs";

const terminalStatuses = new Set(["succeeded", "failed", "cancelled"]);

export function App() {
  const [apiState, setApiState] = useState<ApiState>("checking");
  const [view, setView] = useState<View>("workspace");
  const [actorId, setActorId] = useStoredState("flits.actor", "local-user");
  const [organizationId, setOrganizationId] = useStoredState("flits.organization", "");
  const [projectId, setProjectId] = useStoredState("flits.project", "");
  const [applicationId, setApplicationId] = useStoredState("flits.application", "");

  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [applications, setApplications] = useState<ApplicationRegistration[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [execution, setExecution] = useState<RunExecutionDetails | null>(null);
  const [selectedRunId, setSelectedRunId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [observation, setObservation] = useState<ApiObservation | null>(null);

  const [organizationForm, setOrganizationForm] = useState({
    name: "Demo workspace",
    slug: "demo-workspace",
  });
  const [projectForm, setProjectForm] = useState({
    name: "Web automation",
    slug: "web-automation",
  });
  const [applicationForm, setApplicationForm] = useState({
    name: "YouTube",
    slug: "youtube",
    allowedDomains: "https://www.youtube.com",
  });
  const [environmentForm, setEnvironmentForm] = useState({
    name: "production",
    baseUrl: "https://www.youtube.com",
    variables: '{"locale":"en"}',
    secretReferences: "{}",
  });
  const [workflowForm, setWorkflowForm] = useState({
    name: "Search YouTube",
    slug: "search-youtube",
    definition: youtubeWorkflow,
  });
  const [datasetForm, setDatasetForm] = useState({
    name: "YouTube search data",
    slug: "youtube-search-data",
    definition: youtubeDataset,
  });
  const [runForm, setRunForm] = useState({
    environmentId: "",
    workflowId: "",
    datasetId: "",
  });

  useEffect(() => {
    const controller = new AbortController();
    api
      .readiness(controller.signal)
      .then(() => setApiState("available"))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setApiState("unavailable");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const listener = (event: Event) => {
      setObservation((event as CustomEvent<ApiObservation>).detail);
    };
    window.addEventListener("flits:api-observation", listener);
    return () => window.removeEventListener("flits:api-observation", listener);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listOrganizations()
      .then(({ items }) => {
        if (!active) return;
        setOrganizations(items);
        setOrganizationId((current) => chooseCurrent(current, items));
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [setOrganizationId]);

  useEffect(() => {
    if (!organizationId) {
      setProjects([]);
      setProjectId("");
      return;
    }
    let active = true;
    api
      .listProjects(organizationId)
      .then(({ items }) => {
        if (!active) return;
        setProjects(items);
        setProjectId((current) => chooseCurrent(current, items));
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [organizationId, setProjectId]);

  useEffect(() => {
    if (!organizationId || !projectId) {
      setApplications([]);
      setDatasets([]);
      setRuns([]);
      setApplicationId("");
      return;
    }
    let active = true;
    Promise.all([
      api.listApplications(organizationId, projectId),
      api.listDatasets(organizationId, projectId),
      api.listRuns(organizationId, projectId),
    ])
      .then(([applicationPage, datasetPage, runPage]) => {
        if (!active) return;
        setApplications(applicationPage.items);
        setDatasets(datasetPage.items);
        setRuns([...runPage.items].reverse());
        setApplicationId((current) =>
          chooseCurrent(
            current,
            applicationPage.items.map((item) => item.application),
          ),
        );
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [organizationId, projectId, setApplicationId]);

  useEffect(() => {
    if (!organizationId || !projectId || !applicationId) {
      setEnvironments([]);
      setWorkflows([]);
      return;
    }
    let active = true;
    Promise.all([
      api.listEnvironments(organizationId, projectId, applicationId),
      api.listWorkflows(organizationId, projectId, applicationId),
    ])
      .then(([environmentPage, workflowPage]) => {
        if (!active) return;
        setEnvironments(environmentPage.items);
        setWorkflows(workflowPage.items);
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [applicationId, organizationId, projectId]);

  useEffect(() => {
    setRunForm((current) => ({
      environmentId: environments.some((item) => item.id === current.environmentId)
        ? current.environmentId
        : (environments[0]?.id ?? ""),
      workflowId: workflows.some(
        (item) => item.id === current.workflowId && item.currentVersion !== null,
      )
        ? current.workflowId
        : (workflows.find((item) => item.currentVersion !== null)?.id ?? ""),
      datasetId: datasets.some(
        (item) => item.id === current.datasetId && item.currentVersion !== null,
      )
        ? current.datasetId
        : (datasets.find((item) => item.currentVersion !== null)?.id ?? ""),
    }));
  }, [datasets, environments, workflows]);

  useEffect(() => {
    if (!selectedRunId || !organizationId || !projectId) {
      setExecution(null);
      return;
    }
    let active = true;
    let timer: number | undefined;
    const load = () => {
      api
        .getRunExecution(organizationId, projectId, selectedRunId)
        .then((details) => {
          if (!active) return;
          setExecution(details);
          setRuns((current) =>
            current.map((run) =>
              run.id === details.runId ? { ...run, status: details.status } : run,
            ),
          );
          if (!terminalStatuses.has(details.status)) timer = window.setTimeout(load, 2000);
        })
        .catch((cause: unknown) => active && reportError(cause, setError));
    };
    load();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [organizationId, projectId, selectedRunId]);

  const selectedApplication = useMemo(
    () => applications.find((item) => item.application.id === applicationId),
    [applicationId, applications],
  );

  async function perform(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause) {
      reportError(cause, setError);
    } finally {
      setBusy("");
    }
  }

  function createOrganization(event: FormEvent) {
    event.preventDefault();
    void perform("organization", async () => {
      const created = await api.createOrganization(actorId, organizationForm);
      setOrganizations((current) => [...current, created]);
      setOrganizationId(created.id);
      setNotice(`Created organization “${created.name}”.`);
    });
  }

  function createProject(event: FormEvent) {
    event.preventDefault();
    if (!organizationId) return;
    void perform("project", async () => {
      const created = await api.createProject(actorId, organizationId, projectForm);
      setProjects((current) => [...current, created]);
      setProjectId(created.id);
      setNotice(`Created project “${created.name}”.`);
    });
  }

  function createApplication(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !projectId) return;
    void perform("application", async () => {
      const created = await api.createApplication(actorId, organizationId, projectId, {
        name: applicationForm.name,
        slug: applicationForm.slug,
        allowedDomains: splitLines(applicationForm.allowedDomains),
      });
      setApplications((current) => [...current, created]);
      setApplicationId(created.application.id);
      setNotice(`Registered application “${created.application.name}”.`);
    });
  }

  function createEnvironment(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !projectId || !applicationId) return;
    void perform("environment", async () => {
      const created = await api.createEnvironment(
        actorId,
        organizationId,
        projectId,
        applicationId,
        {
          name: environmentForm.name,
          baseUrl: environmentForm.baseUrl,
          variables: parseStringMap(environmentForm.variables, "Environment variables"),
          secretReferences: parseStringMap(environmentForm.secretReferences, "Secret references"),
        },
      );
      setEnvironments((current) => [...current, created]);
      setNotice(`Created environment “${created.name}”.`);
    });
  }

  function createWorkflow(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !projectId || !applicationId) return;
    void perform("workflow", async () => {
      const body: CreateWorkflowRequest = {
        name: workflowForm.name,
        slug: workflowForm.slug,
        definition: parseJson<CreateWorkflowRequest["definition"]>(
          workflowForm.definition,
          "Workflow definition",
        ),
      };
      const created = await api.createWorkflow(
        actorId,
        organizationId,
        projectId,
        applicationId,
        body,
      );
      setWorkflows((current) => [...current, created]);
      setNotice(`Created workflow draft “${created.name}”.`);
    });
  }

  function publishWorkflow(workflow: Workflow) {
    if (!organizationId || !projectId || !applicationId) return;
    void perform(`publish-workflow-${workflow.id}`, async () => {
      const publication = await api.publishWorkflow(
        actorId,
        organizationId,
        projectId,
        applicationId,
        workflow.id,
        workflow.draftRevision,
      );
      setWorkflows((current) =>
        current.map((item) => (item.id === workflow.id ? publication.workflow : item)),
      );
      setNotice(`Published workflow version ${publication.version.version}.`);
    });
  }

  function createDataset(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !projectId) return;
    void perform("dataset", async () => {
      const body: CreateDatasetRequest = {
        name: datasetForm.name,
        slug: datasetForm.slug,
        definition: parseJson<CreateDatasetRequest["definition"]>(
          datasetForm.definition,
          "Dataset definition",
        ),
      };
      const created = await api.createDataset(actorId, organizationId, projectId, body);
      setDatasets((current) => [...current, created]);
      setNotice(`Created dataset draft “${created.name}”.`);
    });
  }

  function publishDataset(dataset: Dataset) {
    if (!organizationId || !projectId) return;
    void perform(`publish-dataset-${dataset.id}`, async () => {
      const publication = await api.publishDataset(
        actorId,
        organizationId,
        projectId,
        dataset.id,
        dataset.draftRevision,
      );
      setDatasets((current) =>
        current.map((item) => (item.id === dataset.id ? publication.dataset : item)),
      );
      setNotice(`Published dataset version ${publication.version.version}.`);
    });
  }

  function triggerRun(event: FormEvent) {
    event.preventDefault();
    if (!organizationId || !projectId || !applicationId) return;
    const workflow = workflows.find((item) => item.id === runForm.workflowId);
    const dataset = datasets.find((item) => item.id === runForm.datasetId);
    if (!workflow?.currentVersion) {
      setError("Select a published workflow before triggering a run.");
      return;
    }
    void perform("run", async () => {
      const creation = await api.triggerRun(actorId, organizationId, projectId, {
        applicationId,
        environmentId: runForm.environmentId,
        workflowId: workflow.id,
        workflowVersion: workflow.currentVersion!,
        ...(dataset?.currentVersion
          ? { dataset: { datasetId: dataset.id, version: dataset.currentVersion } }
          : {}),
      });
      setRuns((current) => [
        creation.run,
        ...current.filter((item) => item.id !== creation.run.id),
      ]);
      setSelectedRunId(creation.run.id);
      setNotice(`Run ${shortId(creation.run.id)} was queued.`);
    });
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">F</div>
          <div>
            <strong>Flits</strong>
            <span>Automation</span>
          </div>
        </div>
        <nav aria-label="Primary navigation">
          {(["workspace", "author", "runs"] as const).map((item) => (
            <button
              className={view === item ? "nav-item nav-item--active" : "nav-item"}
              key={item}
              onClick={() => setView(item)}
              type="button"
            >
              <span>{item === "workspace" ? "01" : item === "author" ? "02" : "03"}</span>
              {item === "workspace" ? "Workspace" : item === "author" ? "Author" : "Runs"}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className={`health-dot health-dot--${apiState}`} />
          API {apiState}
        </div>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <p className="eyebrow">PHASE 7 · UI CONTROL PLANE</p>
            <h1>
              {view === "workspace"
                ? "Workspace"
                : view === "author"
                  ? "Authoring studio"
                  : "Run console"}
            </h1>
          </div>
          <label className="actor-field">
            <span>Acting as</span>
            <input value={actorId} onChange={(event) => setActorId(event.target.value)} />
          </label>
        </header>

        <section className="scope-bar" aria-label="Current scope">
          <label>
            <span>Organization</span>
            <select
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
            >
              <option value="">Create or select</option>
              {organizations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <span className="scope-divider">/</span>
          <label>
            <span>Project</span>
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              disabled={!organizationId}
            >
              <option value="">Create or select</option>
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <span className="scope-divider">/</span>
          <label>
            <span>Application</span>
            <select
              value={applicationId}
              onChange={(event) => setApplicationId(event.target.value)}
              disabled={!projectId}
            >
              <option value="">Create or select</option>
              {applications.map(({ application }) => (
                <option key={application.id} value={application.id}>
                  {application.name}
                </option>
              ))}
            </select>
          </label>
        </section>

        {error && (
          <div className="alert alert--error">
            <strong>Request failed</strong>
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="alert alert--success">
            <strong>Done</strong>
            <span>{notice}</span>
          </div>
        )}

        {view === "workspace" && (
          <WorkspaceView
            organizationId={organizationId}
            projectId={projectId}
            applicationId={applicationId}
            selectedApplication={selectedApplication}
            environments={environments}
            organizationForm={organizationForm}
            projectForm={projectForm}
            applicationForm={applicationForm}
            environmentForm={environmentForm}
            busy={busy}
            setOrganizationForm={setOrganizationForm}
            setProjectForm={setProjectForm}
            setApplicationForm={setApplicationForm}
            setEnvironmentForm={setEnvironmentForm}
            createOrganization={createOrganization}
            createProject={createProject}
            createApplication={createApplication}
            createEnvironment={createEnvironment}
          />
        )}

        {view === "author" && (
          <AuthorView
            ready={Boolean(organizationId && projectId && applicationId)}
            workflows={workflows}
            datasets={datasets}
            workflowForm={workflowForm}
            datasetForm={datasetForm}
            busy={busy}
            setWorkflowForm={setWorkflowForm}
            setDatasetForm={setDatasetForm}
            createWorkflow={createWorkflow}
            createDataset={createDataset}
            publishWorkflow={publishWorkflow}
            publishDataset={publishDataset}
          />
        )}

        {view === "runs" && (
          <RunsView
            ready={Boolean(organizationId && projectId && applicationId)}
            environments={environments}
            workflows={workflows}
            datasets={datasets}
            runs={runs}
            execution={execution}
            selectedRunId={selectedRunId}
            runForm={runForm}
            busy={busy}
            setRunForm={setRunForm}
            setSelectedRunId={setSelectedRunId}
            triggerRun={triggerRun}
          />
        )}

        <footer className="diagnostics">
          <span>Client diagnostics</span>
          {observation ? (
            <code>
              {observation.method} {observation.path} · {observation.status || "network"} ·{" "}
              {observation.durationMs} ms · {shortId(observation.requestId)}
            </code>
          ) : (
            <code>Waiting for request telemetry</code>
          )}
        </footer>
      </main>
    </div>
  );
}

interface WorkspaceViewProps {
  organizationId: string;
  projectId: string;
  applicationId: string;
  selectedApplication: ApplicationRegistration | undefined;
  environments: Environment[];
  organizationForm: { name: string; slug: string };
  projectForm: { name: string; slug: string };
  applicationForm: { name: string; slug: string; allowedDomains: string };
  environmentForm: {
    name: string;
    baseUrl: string;
    variables: string;
    secretReferences: string;
  };
  busy: string;
  setOrganizationForm: React.Dispatch<React.SetStateAction<{ name: string; slug: string }>>;
  setProjectForm: React.Dispatch<React.SetStateAction<{ name: string; slug: string }>>;
  setApplicationForm: React.Dispatch<
    React.SetStateAction<{ name: string; slug: string; allowedDomains: string }>
  >;
  setEnvironmentForm: React.Dispatch<
    React.SetStateAction<{
      name: string;
      baseUrl: string;
      variables: string;
      secretReferences: string;
    }>
  >;
  createOrganization: (event: FormEvent) => void;
  createProject: (event: FormEvent) => void;
  createApplication: (event: FormEvent) => void;
  createEnvironment: (event: FormEvent) => void;
}

function WorkspaceView(props: WorkspaceViewProps) {
  return (
    <div className="content-grid content-grid--workspace">
      <section className="panel">
        <PanelHeading step="01" title="Organization" description="The top-level tenant boundary." />
        <form onSubmit={props.createOrganization}>
          <TextField
            label="Name"
            value={props.organizationForm.name}
            onChange={(name) => props.setOrganizationForm((value) => ({ ...value, name }))}
          />
          <TextField
            label="Slug"
            value={props.organizationForm.slug}
            onChange={(slug) => props.setOrganizationForm((value) => ({ ...value, slug }))}
          />
          <SubmitButton busy={props.busy === "organization"}>Create organization</SubmitButton>
        </form>
      </section>

      <section className="panel">
        <PanelHeading
          step="02"
          title="Project"
          description="Groups applications, datasets and runs."
        />
        <form onSubmit={props.createProject}>
          <TextField
            label="Name"
            value={props.projectForm.name}
            onChange={(name) => props.setProjectForm((value) => ({ ...value, name }))}
          />
          <TextField
            label="Slug"
            value={props.projectForm.slug}
            onChange={(slug) => props.setProjectForm((value) => ({ ...value, slug }))}
          />
          <SubmitButton disabled={!props.organizationId} busy={props.busy === "project"}>
            Create project
          </SubmitButton>
        </form>
      </section>

      <section className="panel panel--wide">
        <PanelHeading
          step="03"
          title="Application"
          description="Register a website and the origins that workflows may visit."
        />
        <form className="form-grid" onSubmit={props.createApplication}>
          <TextField
            label="Name"
            value={props.applicationForm.name}
            onChange={(name) => props.setApplicationForm((value) => ({ ...value, name }))}
          />
          <TextField
            label="Slug"
            value={props.applicationForm.slug}
            onChange={(slug) => props.setApplicationForm((value) => ({ ...value, slug }))}
          />
          <label className="field field--full">
            <span>Allowed origins · one per line</span>
            <textarea
              rows={3}
              value={props.applicationForm.allowedDomains}
              onChange={(event) =>
                props.setApplicationForm((value) => ({
                  ...value,
                  allowedDomains: event.target.value,
                }))
              }
            />
          </label>
          <SubmitButton disabled={!props.projectId} busy={props.busy === "application"}>
            Register application
          </SubmitButton>
        </form>
        {props.selectedApplication && (
          <div className="resource-summary">
            <span className="resource-icon">APP</span>
            <div>
              <strong>{props.selectedApplication.application.name}</strong>
              <small>{props.selectedApplication.version.allowedDomains.join(", ")}</small>
            </div>
            <Badge tone="neutral">v{props.selectedApplication.version.version}</Badge>
          </div>
        )}
      </section>

      <section className="panel panel--wide">
        <PanelHeading
          step="04"
          title="Environment"
          description="Bind the application to a base URL, variables and secret references."
        />
        <form className="form-grid" onSubmit={props.createEnvironment}>
          <TextField
            label="Name"
            value={props.environmentForm.name}
            onChange={(name) => props.setEnvironmentForm((value) => ({ ...value, name }))}
          />
          <TextField
            label="Base URL"
            type="url"
            value={props.environmentForm.baseUrl}
            onChange={(baseUrl) => props.setEnvironmentForm((value) => ({ ...value, baseUrl }))}
          />
          <label className="field">
            <span>Variables · JSON object</span>
            <textarea
              rows={4}
              value={props.environmentForm.variables}
              onChange={(event) =>
                props.setEnvironmentForm((value) => ({
                  ...value,
                  variables: event.target.value,
                }))
              }
            />
          </label>
          <label className="field">
            <span>Secret references · JSON object</span>
            <textarea
              rows={4}
              value={props.environmentForm.secretReferences}
              onChange={(event) =>
                props.setEnvironmentForm((value) => ({
                  ...value,
                  secretReferences: event.target.value,
                }))
              }
            />
          </label>
          <SubmitButton disabled={!props.applicationId} busy={props.busy === "environment"}>
            Create environment
          </SubmitButton>
        </form>
        <ResourceList empty="No environments yet.">
          {props.environments.map((environment) => (
            <div className="resource-row" key={environment.id}>
              <div>
                <strong>{environment.name}</strong>
                <small>{environment.baseUrl}</small>
              </div>
              <Badge tone="neutral">r{environment.revision}</Badge>
            </div>
          ))}
        </ResourceList>
      </section>
    </div>
  );
}

interface AuthorViewProps {
  ready: boolean;
  workflows: Workflow[];
  datasets: Dataset[];
  workflowForm: { name: string; slug: string; definition: string };
  datasetForm: { name: string; slug: string; definition: string };
  busy: string;
  setWorkflowForm: React.Dispatch<
    React.SetStateAction<{ name: string; slug: string; definition: string }>
  >;
  setDatasetForm: React.Dispatch<
    React.SetStateAction<{ name: string; slug: string; definition: string }>
  >;
  createWorkflow: (event: FormEvent) => void;
  createDataset: (event: FormEvent) => void;
  publishWorkflow: (workflow: Workflow) => void;
  publishDataset: (dataset: Dataset) => void;
}

function AuthorView(props: AuthorViewProps) {
  if (!props.ready) {
    return (
      <EmptyState
        title="Select an application"
        detail="Complete the workspace scope before authoring automation."
      />
    );
  }
  return (
    <div className="author-grid">
      <section className="panel editor-panel">
        <PanelHeading
          step="WF"
          title="Workflow"
          description="Create a validated browser-independent JSON definition."
        />
        <form onSubmit={props.createWorkflow}>
          <div className="form-grid">
            <TextField
              label="Name"
              value={props.workflowForm.name}
              onChange={(name) => props.setWorkflowForm((value) => ({ ...value, name }))}
            />
            <TextField
              label="Slug"
              value={props.workflowForm.slug}
              onChange={(slug) => props.setWorkflowForm((value) => ({ ...value, slug }))}
            />
          </div>
          <JsonEditor
            label="Workflow JSON"
            value={props.workflowForm.definition}
            onChange={(definition) => props.setWorkflowForm((value) => ({ ...value, definition }))}
          />
          <SubmitButton busy={props.busy === "workflow"}>Save workflow draft</SubmitButton>
        </form>
        <ResourceList empty="No workflows yet.">
          {props.workflows.map((workflow) => (
            <div className="resource-row" key={workflow.id}>
              <div>
                <strong>{workflow.name}</strong>
                <small>
                  Draft r{workflow.draftRevision} · {workflow.draftDefinition.steps.length} steps
                </small>
              </div>
              <div className="row-actions">
                <Badge tone={workflow.currentVersion ? "success" : "warning"}>
                  {workflow.currentVersion ? `v${workflow.currentVersion}` : "draft"}
                </Badge>
                <button
                  className="button button--ghost"
                  disabled={props.busy !== "" || workflow.currentVersion !== null}
                  onClick={() => props.publishWorkflow(workflow)}
                  type="button"
                >
                  Publish
                </button>
              </div>
            </div>
          ))}
        </ResourceList>
      </section>

      <section className="panel editor-panel">
        <PanelHeading
          step="DT"
          title="Dataset"
          description="Define one or more reusable JSON data rows."
        />
        <form onSubmit={props.createDataset}>
          <div className="form-grid">
            <TextField
              label="Name"
              value={props.datasetForm.name}
              onChange={(name) => props.setDatasetForm((value) => ({ ...value, name }))}
            />
            <TextField
              label="Slug"
              value={props.datasetForm.slug}
              onChange={(slug) => props.setDatasetForm((value) => ({ ...value, slug }))}
            />
          </div>
          <JsonEditor
            label="Dataset JSON"
            value={props.datasetForm.definition}
            onChange={(definition) => props.setDatasetForm((value) => ({ ...value, definition }))}
          />
          <SubmitButton busy={props.busy === "dataset"}>Save dataset draft</SubmitButton>
        </form>
        <ResourceList empty="No datasets yet.">
          {props.datasets.map((dataset) => (
            <div className="resource-row" key={dataset.id}>
              <div>
                <strong>{dataset.name}</strong>
                <small>
                  Draft r{dataset.draftRevision} · {dataset.draftDefinition.rows.length} rows
                </small>
              </div>
              <div className="row-actions">
                <Badge tone={dataset.currentVersion ? "success" : "warning"}>
                  {dataset.currentVersion ? `v${dataset.currentVersion}` : "draft"}
                </Badge>
                <button
                  className="button button--ghost"
                  disabled={props.busy !== "" || dataset.currentVersion !== null}
                  onClick={() => props.publishDataset(dataset)}
                  type="button"
                >
                  Publish
                </button>
              </div>
            </div>
          ))}
        </ResourceList>
      </section>
    </div>
  );
}

interface RunsViewProps {
  ready: boolean;
  environments: Environment[];
  workflows: Workflow[];
  datasets: Dataset[];
  runs: Run[];
  execution: RunExecutionDetails | null;
  selectedRunId: string;
  runForm: { environmentId: string; workflowId: string; datasetId: string };
  busy: string;
  setRunForm: React.Dispatch<
    React.SetStateAction<{ environmentId: string; workflowId: string; datasetId: string }>
  >;
  setSelectedRunId: (value: string) => void;
  triggerRun: (event: FormEvent) => void;
}

function RunsView(props: RunsViewProps) {
  if (!props.ready) {
    return (
      <EmptyState
        title="Select an application"
        detail="Runs require a complete organization, project and application scope."
      />
    );
  }
  return (
    <div className="runs-layout">
      <section className="panel run-launcher">
        <PanelHeading
          step="RUN"
          title="New execution"
          description="Execute immutable published versions in Chromium."
        />
        <form onSubmit={props.triggerRun}>
          <SelectField
            label="Environment"
            value={props.runForm.environmentId}
            onChange={(environmentId) => props.setRunForm((value) => ({ ...value, environmentId }))}
            options={props.environments.map((item) => ({
              value: item.id,
              label: `${item.name} · ${item.baseUrl}`,
            }))}
          />
          <SelectField
            label="Workflow"
            value={props.runForm.workflowId}
            onChange={(workflowId) => props.setRunForm((value) => ({ ...value, workflowId }))}
            options={props.workflows
              .filter((item) => item.currentVersion)
              .map((item) => ({
                value: item.id,
                label: `${item.name} · v${item.currentVersion}`,
              }))}
          />
          <SelectField
            label="Dataset"
            value={props.runForm.datasetId}
            onChange={(datasetId) => props.setRunForm((value) => ({ ...value, datasetId }))}
            options={props.datasets
              .filter((item) => item.currentVersion)
              .map((item) => ({
                value: item.id,
                label: `${item.name} · v${item.currentVersion}`,
              }))}
            optional
          />
          <SubmitButton
            disabled={!props.runForm.environmentId || !props.runForm.workflowId}
            busy={props.busy === "run"}
          >
            Trigger run
          </SubmitButton>
        </form>
        <ResourceList empty="No runs yet.">
          {props.runs.map((run) => (
            <button
              className={props.selectedRunId === run.id ? "run-row run-row--active" : "run-row"}
              key={run.id}
              onClick={() => props.setSelectedRunId(run.id)}
              type="button"
            >
              <div>
                <strong>{shortId(run.id)}</strong>
                <small>{formatDate(run.createdAt)}</small>
              </div>
              <StatusBadge status={run.status} />
            </button>
          ))}
        </ResourceList>
      </section>

      <section className="panel execution-panel">
        <PanelHeading
          step="OBS"
          title="Execution trace"
          description="Live attempt, output, timing and failure evidence."
        />
        {!props.execution ? (
          <EmptyState
            title="Choose a run"
            detail="Select a run to inspect its execution timeline."
            compact
          />
        ) : (
          <div className="execution-detail">
            <div className="execution-head">
              <div>
                <span>Run {shortId(props.execution.runId)}</span>
                <strong>
                  {props.execution.attempts.length} attempt
                  {props.execution.attempts.length === 1 ? "" : "s"}
                </strong>
              </div>
              <StatusBadge status={props.execution.status} />
            </div>
            {props.execution.attempts.map((attempt) => (
              <article className="attempt" key={attempt.id}>
                <div className="attempt-head">
                  <div>
                    <span>Case {attempt.caseIndex + 1}</span>
                    <small>{attempt.workerId}</small>
                  </div>
                  <StatusBadge status={attempt.status} />
                </div>
                {Object.keys(attempt.outputs).length > 0 && (
                  <pre className="outputs">{JSON.stringify(attempt.outputs, null, 2)}</pre>
                )}
                {attempt.errorMessage && (
                  <div className="inline-error">
                    <strong>{attempt.errorCode}</strong>
                    {attempt.errorMessage}
                  </div>
                )}
                <ol className="timeline">
                  {attempt.steps.map((step) => (
                    <li className={`timeline-step timeline-step--${step.status}`} key={step.id}>
                      <span className="timeline-dot" />
                      <div>
                        <strong>{step.stepId}</strong>
                        <small>
                          {step.stepType} · {step.durationMs} ms
                        </small>
                        {step.errorMessage && <p>{step.errorMessage}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
                {attempt.artifacts.length > 0 && (
                  <div className="artifact-list">
                    {attempt.artifacts.map((artifact) => (
                      <span key={artifact.id}>
                        Screenshot · {artifact.name} · {formatBytes(artifact.byteSize)}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function PanelHeading(props: { step: string; title: string; description: string }) {
  return (
    <div className="panel-heading">
      <span>{props.step}</span>
      <div>
        <h2>{props.title}</h2>
        <p>{props.description}</p>
      </div>
    </div>
  );
}

function TextField(props: {
  label: string;
  value: string;
  type?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        required
        type={props.type ?? "text"}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  );
}

function SelectField(props: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  optional?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select
        required={!props.optional}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      >
        <option value="">
          {props.optional ? "No dataset" : `Select ${props.label.toLowerCase()}`}
        </option>
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function JsonEditor(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="field json-editor">
      <span>{props.label}</span>
      <textarea
        required
        spellCheck={false}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  );
}

function SubmitButton(props: { children: React.ReactNode; busy: boolean; disabled?: boolean }) {
  return (
    <button
      className="button button--primary"
      disabled={props.disabled || props.busy}
      type="submit"
    >
      {props.busy ? "Working…" : props.children}
    </button>
  );
}

function ResourceList(props: { children: React.ReactNode; empty: string }) {
  const children = Array.isArray(props.children) ? props.children : [props.children];
  return (
    <div className="resource-list">
      {children.length > 0 ? props.children : <p className="empty-copy">{props.empty}</p>}
    </div>
  );
}

function Badge(props: { children: React.ReactNode; tone: "neutral" | "success" | "warning" }) {
  return <span className={`badge badge--${props.tone}`}>{props.children}</span>;
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "succeeded"
      ? "success"
      : status === "failed" || status === "cancelled"
        ? "danger"
        : "progress";
  return (
    <span className={`status-badge status-badge--${tone}`}>
      <i />
      {status}
    </span>
  );
}

function EmptyState(props: { title: string; detail: string; compact?: boolean }) {
  return (
    <div className={props.compact ? "empty-state empty-state--compact" : "empty-state"}>
      <span>F</span>
      <h2>{props.title}</h2>
      <p>{props.detail}</p>
    </div>
  );
}

function useStoredState(key: string, initialValue: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? initialValue);
  const setStoredValue: React.Dispatch<React.SetStateAction<string>> = useCallback(
    (next) => {
      setValue((current) => {
        const resolved = typeof next === "function" ? next(current) : next;
        localStorage.setItem(key, resolved);
        return resolved;
      });
    },
    [key],
  );
  return [value, setStoredValue] as const;
}

function chooseCurrent<T extends { id: string }>(current: string, items: T[]) {
  return items.some((item) => item.id === current) ? current : (items[0]?.id ?? "");
}

function splitLines(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseJson<T>(value: string, label: string): T {
  try {
    return JSON.parse(value) as T;
  } catch (cause) {
    throw new Error(
      `${label} is not valid JSON: ${cause instanceof Error ? cause.message : "unknown error"}`,
      { cause },
    );
  }
}

function parseStringMap(value: string, label: string) {
  const parsed = parseJson<unknown>(value, label);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.values(parsed).some((item) => typeof item !== "string")
  ) {
    throw new Error(`${label} must be a JSON object containing only string values.`);
  }
  return parsed as Record<string, string>;
}

function reportError(cause: unknown, setter: (message: string) => void) {
  if (cause instanceof ApiClientError) {
    setter(`${cause.message} · ${cause.code} · request ${shortId(cause.requestId)}`);
    return;
  }
  setter(cause instanceof Error ? cause.message : "An unexpected error occurred.");
}

function shortId(value: string) {
  return value.slice(0, 8);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatBytes(value: number) {
  return value < 1024 ? `${value} B` : `${(value / 1024).toFixed(1)} KB`;
}
