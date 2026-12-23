import type {
  ApplicationListResponse,
  ApplicationRegistration,
  CreateDatasetRequest,
  CreateEnvironmentRequest,
  CreateOrganizationRequest,
  CreateProjectRequest,
  CreateWorkflowRequest,
  DatasetListResponse,
  DatasetPublication,
  Environment,
  EnvironmentListResponse,
  Organization,
  OrganizationListResponse,
  Project,
  ProjectListResponse,
  RegisterApplicationRequest,
  RunCreation,
  RunExecutionDetails,
  RunListResponse,
  TriggerRunRequest,
  UpdateDatasetDraftRequest,
  UpdateWorkflowDraftRequest,
  Workflow,
  WorkflowListResponse,
  WorkflowPublication,
} from "@flits/contracts";

const apiRoot = "/api/v1";

export interface ApiObservation {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId: string;
  ok: boolean;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly requestId: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT";
  actorId?: string;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const requestId = crypto.randomUUID();
  const startedAt = performance.now();
  let status = 0;
  let ok = false;

  try {
    const response = await fetch(`${apiRoot}${path}`, {
      method,
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        "x-request-id": requestId,
        ...(options.actorId ? { "x-flits-actor-id": options.actorId } : {}),
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    status = response.status;
    ok = response.ok;
    const payload = (await response.json()) as unknown;
    if (!response.ok) {
      const error = isApiError(payload) ? payload.error : undefined;
      throw new ApiClientError(
        error?.message ?? `Request failed with status ${response.status}`,
        error?.code ?? "HTTP_ERROR",
        error?.requestId ?? response.headers.get("x-request-id") ?? requestId,
        response.status,
      );
    }
    return payload as T;
  } finally {
    publishObservation({
      method,
      path,
      status,
      durationMs: Math.round(performance.now() - startedAt),
      requestId,
      ok,
    });
  }
}

function isApiError(value: unknown): value is {
  error: { code: string; message: string; requestId?: string };
} {
  if (!value || typeof value !== "object" || !("error" in value)) return false;
  const error = (value as { error?: unknown }).error;
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    "message" in error &&
    typeof (error as { code: unknown }).code === "string" &&
    typeof (error as { message: unknown }).message === "string",
  );
}

function publishObservation(observation: ApiObservation) {
  window.dispatchEvent(
    new CustomEvent<ApiObservation>("flits:api-observation", { detail: observation }),
  );
}

const projectPath = (organizationId: string, projectId: string) =>
  `/organizations/${organizationId}/projects/${projectId}`;
const applicationPath = (organizationId: string, projectId: string, applicationId: string) =>
  `${projectPath(organizationId, projectId)}/applications/${applicationId}`;

export const api = {
  readiness: (signal?: AbortSignal) =>
    request<{ status: string }>("/health/ready", signal ? { signal } : {}),

  listOrganizations: () => request<OrganizationListResponse>("/organizations?limit=100"),
  createOrganization: (actorId: string, body: CreateOrganizationRequest) =>
    request<Organization>("/organizations", { method: "POST", actorId, body }),

  listProjects: (organizationId: string) =>
    request<ProjectListResponse>(`/organizations/${organizationId}/projects?limit=100`),
  createProject: (actorId: string, organizationId: string, body: CreateProjectRequest) =>
    request<Project>(`/organizations/${organizationId}/projects`, {
      method: "POST",
      actorId,
      body,
    }),

  listApplications: (organizationId: string, projectId: string) =>
    request<ApplicationListResponse>(
      `${projectPath(organizationId, projectId)}/applications?limit=100`,
    ),
  createApplication: (
    actorId: string,
    organizationId: string,
    projectId: string,
    body: RegisterApplicationRequest,
  ) =>
    request<ApplicationRegistration>(`${projectPath(organizationId, projectId)}/applications`, {
      method: "POST",
      actorId,
      body,
    }),

  listEnvironments: (organizationId: string, projectId: string, applicationId: string) =>
    request<EnvironmentListResponse>(
      `${applicationPath(organizationId, projectId, applicationId)}/environments?limit=100`,
    ),
  createEnvironment: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    body: CreateEnvironmentRequest,
  ) =>
    request<Environment>(
      `${applicationPath(organizationId, projectId, applicationId)}/environments`,
      {
        method: "POST",
        actorId,
        body,
      },
    ),

  listWorkflows: (organizationId: string, projectId: string, applicationId: string) =>
    request<WorkflowListResponse>(
      `${applicationPath(organizationId, projectId, applicationId)}/workflows?limit=100`,
    ),
  createWorkflow: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    body: CreateWorkflowRequest,
  ) =>
    request<WorkflowPublication["workflow"]>(
      `${applicationPath(organizationId, projectId, applicationId)}/workflows`,
      { method: "POST", actorId, body },
    ),
  publishWorkflow: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    workflowId: string,
    expectedRevision: number,
  ) =>
    request<WorkflowPublication>(
      `${applicationPath(organizationId, projectId, applicationId)}/workflows/${workflowId}/publish`,
      { method: "POST", actorId, body: { expectedRevision } },
    ),
  updateWorkflow: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    workflowId: string,
    body: UpdateWorkflowDraftRequest,
  ) =>
    request<Workflow>(
      `${applicationPath(organizationId, projectId, applicationId)}/workflows/${workflowId}/draft`,
      { method: "PUT", actorId, body },
    ),
  getWorkflowVersion: (
    organizationId: string,
    projectId: string,
    applicationId: string,
    workflowId: string,
    version: number,
  ) =>
    request<WorkflowPublication>(
      `${applicationPath(organizationId, projectId, applicationId)}/workflows/${workflowId}/versions/${version}`,
    ),

  listDatasets: (organizationId: string, projectId: string) =>
    request<DatasetListResponse>(`${projectPath(organizationId, projectId)}/datasets?limit=100`),
  createDataset: (
    actorId: string,
    organizationId: string,
    projectId: string,
    body: CreateDatasetRequest,
  ) =>
    request<DatasetPublication["dataset"]>(`${projectPath(organizationId, projectId)}/datasets`, {
      method: "POST",
      actorId,
      body,
    }),
  publishDataset: (
    actorId: string,
    organizationId: string,
    projectId: string,
    datasetId: string,
    expectedRevision: number,
  ) =>
    request<DatasetPublication>(
      `${projectPath(organizationId, projectId)}/datasets/${datasetId}/publish`,
      {
        method: "POST",
        actorId,
        body: { expectedRevision },
      },
    ),
  updateDataset: (
    actorId: string,
    organizationId: string,
    projectId: string,
    datasetId: string,
    body: UpdateDatasetDraftRequest,
  ) =>
    request<DatasetPublication["dataset"]>(
      `${projectPath(organizationId, projectId)}/datasets/${datasetId}/draft`,
      { method: "PUT", actorId, body },
    ),
  getDatasetVersion: (
    organizationId: string,
    projectId: string,
    datasetId: string,
    version: number,
  ) =>
    request<DatasetPublication>(
      `${projectPath(organizationId, projectId)}/datasets/${datasetId}/versions/${version}`,
    ),

  listRuns: (organizationId: string, projectId: string) =>
    request<RunListResponse>(`${projectPath(organizationId, projectId)}/runs?limit=100`),
  triggerRun: (
    actorId: string,
    organizationId: string,
    projectId: string,
    body: TriggerRunRequest,
  ) =>
    request<RunCreation>(`${projectPath(organizationId, projectId)}/runs`, {
      method: "POST",
      actorId,
      idempotencyKey: crypto.randomUUID(),
      body,
    }),
  getRunExecution: (organizationId: string, projectId: string, runId: string) =>
    request<RunExecutionDetails>(
      `${projectPath(organizationId, projectId)}/runs/${runId}/execution`,
    ),
  artifactContentUrl: (
    organizationId: string,
    projectId: string,
    runId: string,
    artifactId: string,
  ) =>
    `${apiRoot}${projectPath(organizationId, projectId)}/runs/${runId}/artifacts/${artifactId}/content`,
};
