import type {
  ApplicationRegistration,
  CreateDatasetRequest,
  CreateEnvironmentRequest,
  CreateOrganizationRequest,
  CreateProjectRequest,
  CreateWorkflowRequest,
  Dataset,
  DatasetPublication,
  Environment,
  Organization,
  Project,
  RegisterApplicationRequest,
  Run,
  RunCreation,
  TriggerRunRequest,
  UpdateDatasetDraftRequest,
  UpdateWorkflowDraftRequest,
  Workflow,
  WorkflowPublication,
} from "@autrilo/contracts";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { api, ApiClientError, type ApiObservation } from "../api.js";
import { shortId } from "../lib/format.js";
import { useAuth } from "./AuthContext.js";

type ApiState = "checking" | "available" | "unavailable";

interface WorkspaceContextValue {
  actorId: string;
  setActorId: (value: string) => void;
  apiState: ApiState;
  observation: ApiObservation | null;
  error: string;
  notice: string;
  busy: string;
  clearMessages: () => void;
  organizations: Organization[];
  projects: Project[];
  applications: ApplicationRegistration[];
  environments: Environment[];
  workflows: Workflow[];
  datasets: Dataset[];
  runs: Run[];
  organizationId: string;
  projectId: string;
  applicationId: string;
  setOrganizationId: (value: string) => void;
  setProjectId: (value: string) => void;
  setApplicationId: (value: string) => void;
  selectedOrganization: Organization | undefined;
  selectedProject: Project | undefined;
  selectedApplication: ApplicationRegistration | undefined;
  createOrganization: (input: CreateOrganizationRequest) => Promise<Organization | undefined>;
  createProject: (input: CreateProjectRequest) => Promise<Project | undefined>;
  createApplication: (
    input: RegisterApplicationRequest,
  ) => Promise<ApplicationRegistration | undefined>;
  createEnvironment: (input: CreateEnvironmentRequest) => Promise<Environment | undefined>;
  saveWorkflow: (
    input: CreateWorkflowRequest,
    existing?: Workflow,
  ) => Promise<Workflow | undefined>;
  publishWorkflow: (workflow: Workflow) => Promise<WorkflowPublication | undefined>;
  saveDataset: (input: CreateDatasetRequest, existing?: Dataset) => Promise<Dataset | undefined>;
  publishDataset: (dataset: Dataset) => Promise<DatasetPublication | undefined>;
  triggerRun: (input: TriggerRunRequest) => Promise<RunCreation | undefined>;
  refreshWorkflows: () => Promise<void>;
  refreshRuns: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const actorId = auth.user!.id;
  const [organizationId, setOrganizationIdState] = useStoredState("autrilo.organization", "");
  const [projectId, setProjectIdState] = useStoredState("autrilo.project", "");
  const [applicationId, setApplicationIdState] = useStoredState("autrilo.application", "");
  const [apiState, setApiState] = useState<ApiState>("checking");
  const [observation, setObservation] = useState<ApiObservation | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [applications, setApplications] = useState<ApplicationRegistration[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);

  const setActorId = useCallback((_value: string) => undefined, []);
  const setOrganizationId = useCallback(
    (value: string) => {
      setOrganizationIdState(value);
      setProjectIdState("");
      setApplicationIdState("");
    },
    [setApplicationIdState, setOrganizationIdState, setProjectIdState],
  );
  const setProjectId = useCallback(
    (value: string) => {
      setProjectIdState(value);
      setApplicationIdState("");
    },
    [setApplicationIdState, setProjectIdState],
  );
  const setApplicationId = useCallback(
    (value: string) => setApplicationIdState(value),
    [setApplicationIdState],
  );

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
    window.addEventListener("autrilo:api-observation", listener);
    return () => window.removeEventListener("autrilo:api-observation", listener);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listOrganizations()
      .then(({ items }) => {
        if (!active) return;
        setOrganizations(items);
        setOrganizationIdState((current) => chooseCurrent(current, items));
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [setOrganizationIdState]);

  useEffect(() => {
    if (!organizationId) {
      setProjects([]);
      return;
    }
    let active = true;
    api
      .listProjects(organizationId)
      .then(({ items }) => {
        if (!active) return;
        setProjects(items);
        setProjectIdState((current) => chooseCurrent(current, items));
      })
      .catch((cause: unknown) => active && reportError(cause, setError));
    return () => {
      active = false;
    };
  }, [organizationId, setProjectIdState]);

  useEffect(() => {
    if (!organizationId || !projectId) {
      setApplications([]);
      setDatasets([]);
      setRuns([]);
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
        setApplicationIdState((current) =>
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
  }, [organizationId, projectId, setApplicationIdState]);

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

  const clearMessages = useCallback(() => {
    setError("");
    setNotice("");
  }, []);

  const mutate = useCallback(async <T,>(label: string, operation: () => Promise<T>) => {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      return await operation();
    } catch (cause) {
      reportError(cause, setError);
      return undefined;
    } finally {
      setBusy("");
    }
  }, []);

  const createOrganization = useCallback(
    (input: CreateOrganizationRequest) =>
      mutate("organization.create", async () => {
        const created = await api.createOrganization(actorId, input);
        setOrganizations((current) => [...current, created]);
        setOrganizationIdState(created.id);
        setNotice(`Created organization “${created.name}”.`);
        return created;
      }),
    [actorId, mutate, setOrganizationIdState],
  );

  const createProject = useCallback(
    (input: CreateProjectRequest) =>
      mutate("project.create", async () => {
        if (!organizationId) throw new Error("Select an organization first.");
        const created = await api.createProject(actorId, organizationId, input);
        setProjects((current) => [...current, created]);
        setProjectIdState(created.id);
        setNotice(`Created project “${created.name}”.`);
        return created;
      }),
    [actorId, mutate, organizationId, setProjectIdState],
  );

  const createApplication = useCallback(
    (input: RegisterApplicationRequest) =>
      mutate("application.create", async () => {
        ensureProjectScope(organizationId, projectId);
        const created = await api.createApplication(actorId, organizationId, projectId, input);
        setApplications((current) => [...current, created]);
        setApplicationIdState(created.application.id);
        setNotice(`Registered application “${created.application.name}”.`);
        return created;
      }),
    [actorId, mutate, organizationId, projectId, setApplicationIdState],
  );

  const createEnvironment = useCallback(
    (input: CreateEnvironmentRequest) =>
      mutate("environment.create", async () => {
        ensureApplicationScope(organizationId, projectId, applicationId);
        const created = await api.createEnvironment(
          actorId,
          organizationId,
          projectId,
          applicationId,
          input,
        );
        setEnvironments((current) => [...current, created]);
        setNotice(`Created environment “${created.name}”.`);
        return created;
      }),
    [actorId, applicationId, mutate, organizationId, projectId],
  );

  const saveWorkflow = useCallback(
    (input: CreateWorkflowRequest, existing?: Workflow) =>
      mutate("workflow.save", async () => {
        ensureApplicationScope(organizationId, projectId, applicationId);
        const saved = existing
          ? await api.updateWorkflow(
              actorId,
              organizationId,
              projectId,
              applicationId,
              existing.id,
              {
                name: input.name,
                definition: input.definition,
                expectedRevision: existing.draftRevision,
              } satisfies UpdateWorkflowDraftRequest,
            )
          : await api.createWorkflow(actorId, organizationId, projectId, applicationId, input);
        setWorkflows((current) => upsert(current, saved));
        setNotice(existing ? "Workflow draft saved." : `Created workflow “${saved.name}”.`);
        return saved;
      }),
    [actorId, applicationId, mutate, organizationId, projectId],
  );

  const publishWorkflow = useCallback(
    (workflow: Workflow) =>
      mutate("workflow.publish", async () => {
        ensureApplicationScope(organizationId, projectId, applicationId);
        const publication = await api.publishWorkflow(
          actorId,
          organizationId,
          projectId,
          applicationId,
          workflow.id,
          workflow.draftRevision,
        );
        setWorkflows((current) => upsert(current, publication.workflow));
        setNotice(`Published workflow v${publication.version.version}.`);
        return publication;
      }),
    [actorId, applicationId, mutate, organizationId, projectId],
  );

  const saveDataset = useCallback(
    (input: CreateDatasetRequest, existing?: Dataset) =>
      mutate("dataset.save", async () => {
        ensureProjectScope(organizationId, projectId);
        const saved = existing
          ? await api.updateDataset(actorId, organizationId, projectId, existing.id, {
              name: input.name,
              definition: input.definition,
              expectedRevision: existing.draftRevision,
            } satisfies UpdateDatasetDraftRequest)
          : await api.createDataset(actorId, organizationId, projectId, input);
        setDatasets((current) => upsert(current, saved));
        setNotice(existing ? "Dataset draft saved." : `Created dataset “${saved.name}”.`);
        return saved;
      }),
    [actorId, mutate, organizationId, projectId],
  );

  const publishDataset = useCallback(
    (dataset: Dataset) =>
      mutate("dataset.publish", async () => {
        ensureProjectScope(organizationId, projectId);
        const publication = await api.publishDataset(
          actorId,
          organizationId,
          projectId,
          dataset.id,
          dataset.draftRevision,
        );
        setDatasets((current) => upsert(current, publication.dataset));
        setNotice(`Published dataset v${publication.version.version}.`);
        return publication;
      }),
    [actorId, mutate, organizationId, projectId],
  );

  const triggerRun = useCallback(
    (input: TriggerRunRequest) =>
      mutate("run.trigger", async () => {
        ensureProjectScope(organizationId, projectId);
        const creation = await api.triggerRun(actorId, organizationId, projectId, input);
        setRuns((current) => [
          creation.run,
          ...current.filter((run) => run.id !== creation.run.id),
        ]);
        setNotice(`Run ${shortId(creation.run.id)} was queued.`);
        return creation;
      }),
    [actorId, mutate, organizationId, projectId],
  );

  const refreshRuns = useCallback(async () => {
    if (!organizationId || !projectId) return;
    try {
      const page = await api.listRuns(organizationId, projectId);
      setRuns([...page.items].reverse());
    } catch (cause) {
      reportError(cause, setError);
    }
  }, [organizationId, projectId]);

  const refreshWorkflows = useCallback(async () => {
    if (!organizationId || !projectId || !applicationId) return;
    try {
      const page = await api.listWorkflows(organizationId, projectId, applicationId);
      setWorkflows(page.items);
    } catch (cause) {
      reportError(cause, setError);
    }
  }, [applicationId, organizationId, projectId]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      actorId,
      setActorId,
      apiState,
      observation,
      error,
      notice,
      busy,
      clearMessages,
      organizations,
      projects,
      applications,
      environments,
      workflows,
      datasets,
      runs,
      organizationId,
      projectId,
      applicationId,
      setOrganizationId,
      setProjectId,
      setApplicationId,
      selectedOrganization: organizations.find((item) => item.id === organizationId),
      selectedProject: projects.find((item) => item.id === projectId),
      selectedApplication: applications.find((item) => item.application.id === applicationId),
      createOrganization,
      createProject,
      createApplication,
      createEnvironment,
      saveWorkflow,
      publishWorkflow,
      saveDataset,
      publishDataset,
      triggerRun,
      refreshWorkflows,
      refreshRuns,
    }),
    [
      actorId,
      apiState,
      applicationId,
      applications,
      busy,
      clearMessages,
      createApplication,
      createEnvironment,
      createOrganization,
      createProject,
      datasets,
      environments,
      error,
      notice,
      observation,
      organizationId,
      organizations,
      projectId,
      projects,
      publishDataset,
      publishWorkflow,
      refreshRuns,
      refreshWorkflows,
      runs,
      saveDataset,
      saveWorkflow,
      setActorId,
      setApplicationId,
      setOrganizationId,
      setProjectId,
      triggerRun,
      workflows,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return context;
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

function upsert<T extends { id: string }>(items: T[], value: T) {
  return items.some((item) => item.id === value.id)
    ? items.map((item) => (item.id === value.id ? value : item))
    : [...items, value];
}

function ensureProjectScope(organizationId: string, projectId: string): void {
  if (!organizationId || !projectId) throw new Error("Select an organization and project first.");
}

function ensureApplicationScope(
  organizationId: string,
  projectId: string,
  applicationId: string,
): void {
  ensureProjectScope(organizationId, projectId);
  if (!applicationId) throw new Error("Select an application first.");
}

function reportError(cause: unknown, setter: (message: string) => void) {
  if (cause instanceof ApiClientError) {
    setter(`${cause.message} · ${cause.code} · request ${shortId(cause.requestId)}`);
    return;
  }
  setter(cause instanceof Error ? cause.message : "An unexpected error occurred.");
}
