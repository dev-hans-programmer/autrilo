import type {
  ApplicationListResponse,
  AuthResponse,
  ApplicationRegistration,
  CommitRecorderWorkflowRequest,
  CreateRecorderSessionRequest,
  CreateDatasetRequest,
  CreateEnvironmentRequest,
  CreateInvitationRequest,
  CreateOrganizationRequest,
  CreateProjectRequest,
  CreateWorkflowRequest,
  DatasetListResponse,
  DatasetPublication,
  Environment,
  EnvironmentListResponse,
  Member,
  InvitationMetadata,
  InvitationPreview,
  Organization,
  OrganizationListResponse,
  Project,
  ProjectListResponse,
  RegisterRequest,
  RegisterApplicationRequest,
  RetentionPolicy,
  RecorderEvent,
  RecorderLiveServerMessage,
  RecordedStepListResponse,
  RecorderSession,
  RecorderSessionListResponse,
  RecorderWorkflowPreview,
  RunCreation,
  RunConfiguration,
  SaveRunConfigurationRequest,
  RunExecutionDetails,
  RunListResponse,
  SessionResponse,
  SecurityAuditEvent,
  TriggerRunRequest,
  UpdateDatasetDraftRequest,
  UpdateRecordedStepsRequest,
  UpdateWorkflowDraftRequest,
  Workflow,
  WorkflowListResponse,
  WorkflowPublication,
  VaultSecretMetadata,
} from "@autrilo/contracts";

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
  method?: "GET" | "POST" | "PUT" | "DELETE";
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
      credentials: "same-origin",
      ...(options.signal ? { signal: options.signal } : {}),
      headers: {
        "x-request-id": requestId,
        ...(options.actorId ? { "x-autrilo-actor-id": options.actorId } : {}),
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        ...(!["GET", "HEAD"].includes(method) && csrfToken()
          ? { "x-csrf-token": csrfToken()! }
          : {}),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    status = response.status;
    ok = response.ok;
    const payload = response.status === 204 ? undefined : ((await response.json()) as unknown);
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

function csrfToken(): string | undefined {
  return document.cookie
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith("autrilo_csrf="))
    ?.slice("autrilo_csrf=".length);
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
    new CustomEvent<ApiObservation>("autrilo:api-observation", { detail: observation }),
  );
}

const projectPath = (organizationId: string, projectId: string) =>
  `/organizations/${organizationId}/projects/${projectId}`;
const applicationPath = (organizationId: string, projectId: string, applicationId: string) =>
  `${projectPath(organizationId, projectId)}/applications/${applicationId}`;
const recorderPath = (organizationId: string, projectId: string, applicationId: string) =>
  `${applicationPath(organizationId, projectId, applicationId)}/recorder-sessions`;

export const api = {
  session: () => request<SessionResponse>("/auth/session"),
  register: (body: RegisterRequest) =>
    request<AuthResponse>("/auth/register", { method: "POST", body }),
  login: (email: string, password: string) =>
    request<AuthResponse>("/auth/login", { method: "POST", body: { email, password } }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  previewInvitation: (token: string) =>
    request<InvitationPreview>("/invitations/preview", { method: "POST", body: { token } }),
  acceptInvitation: (token: string) =>
    request<{ organizationId: string }>("/invitations/accept", {
      method: "POST",
      body: { token },
    }),
  listInvitations: (organizationId: string) =>
    request<{ items: InvitationMetadata[] }>(`/organizations/${organizationId}/invitations`),
  createInvitation: (organizationId: string, body: CreateInvitationRequest) =>
    request<{ invitation: InvitationMetadata; token: string }>(
      `/organizations/${organizationId}/invitations`,
      { method: "POST", body },
    ),
  rotateInvitation: (organizationId: string, invitationId: string) =>
    request<{ token: string; expiresAt: string }>(
      `/organizations/${organizationId}/invitations/${invitationId}/rotate`,
      { method: "POST", body: { expiresInDays: 7 } },
    ),
  revokeInvitation: (organizationId: string, invitationId: string) =>
    request<void>(`/organizations/${organizationId}/invitations/${invitationId}`, {
      method: "DELETE",
    }),
  listMembers: (organizationId: string) =>
    request<{ items: Member[] }>(`/organizations/${organizationId}/members`),
  addMember: (organizationId: string, email: string, role: Member["organizationRole"]) =>
    request<Member>(`/organizations/${organizationId}/members`, {
      method: "POST",
      body: { email, role },
    }),
  setOrganizationRole: (organizationId: string, userId: string, role: Member["organizationRole"]) =>
    request<void>(`/organizations/${organizationId}/members/${userId}`, {
      method: "PUT",
      body: { role },
    }),
  removeOrganizationMember: (organizationId: string, userId: string) =>
    request<void>(`/organizations/${organizationId}/members/${userId}`, {
      method: "DELETE",
    }),
  setProjectRole: (
    organizationId: string,
    projectId: string,
    userId: string,
    role: Member["projectRoles"][number]["role"],
  ) =>
    request<void>(`/organizations/${organizationId}/projects/${projectId}/members/${userId}`, {
      method: "PUT",
      body: { role },
    }),
  listSecrets: (organizationId: string, projectId: string) =>
    request<{ items: VaultSecretMetadata[] }>(
      `/organizations/${organizationId}/projects/${projectId}/secrets`,
    ),
  createSecret: (organizationId: string, projectId: string, name: string, value: string) =>
    request<VaultSecretMetadata>(`/organizations/${organizationId}/projects/${projectId}/secrets`, {
      method: "POST",
      body: { name, value },
    }),
  deleteSecret: (organizationId: string, projectId: string, secretId: string) =>
    request<void>(`/organizations/${organizationId}/projects/${projectId}/secrets/${secretId}`, {
      method: "DELETE",
    }),
  listAuditEvents: (organizationId: string, projectId?: string) =>
    request<{ items: SecurityAuditEvent[] }>(
      `/organizations/${organizationId}/audit-events?limit=100${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`,
    ),
  getRetention: (organizationId: string, projectId: string) =>
    request<RetentionPolicy>(`/organizations/${organizationId}/projects/${projectId}/retention`),
  updateRetention: (
    organizationId: string,
    projectId: string,
    body: Pick<RetentionPolicy, "runDays" | "artifactDays" | "auditDays">,
  ) =>
    request<RetentionPolicy>(`/organizations/${organizationId}/projects/${projectId}/retention`, {
      method: "PUT",
      body,
    }),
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
  listRunConfigurations: (organizationId: string, projectId: string, applicationId: string) =>
    request<{ items: RunConfiguration[] }>(
      `${projectPath(organizationId, projectId)}/run-configurations?applicationId=${encodeURIComponent(applicationId)}`,
    ),
  saveRunConfiguration: (
    actorId: string,
    organizationId: string,
    projectId: string,
    body: SaveRunConfigurationRequest,
  ) =>
    request<RunConfiguration>(`${projectPath(organizationId, projectId)}/run-configurations`, {
      method: "POST",
      actorId,
      body,
    }),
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
    `${apiRoot}${projectPath(organizationId, projectId)}/runs/${runId}/artifacts/${artifactId}/access`,

  listRecorderSessions: (organizationId: string, projectId: string, applicationId: string) =>
    request<RecorderSessionListResponse>(recorderPath(organizationId, projectId, applicationId)),
  listRecordedSteps: (
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
  ) =>
    request<RecordedStepListResponse>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/steps`,
    ),
  updateRecordedSteps: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    body: UpdateRecordedStepsRequest,
  ) =>
    request<RecordedStepListResponse>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/steps`,
      { method: "PUT", actorId, body },
    ),
  commitRecorderWorkflow: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    body: CommitRecorderWorkflowRequest,
  ) =>
    request<Workflow>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/commit`,
      { method: "POST", actorId, body },
    ),
  previewRecorderWorkflow: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    expectedRevision: number,
  ) =>
    request<RecorderWorkflowPreview>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/preview`,
      { method: "POST", actorId, body: { expectedRevision } },
    ),
  recorderAssertionPicker: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    active: boolean,
  ) =>
    request<RecorderSession>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/assertion-picker`,
      { method: active ? "POST" : "DELETE", actorId },
    ),
  createRecorderSession: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    body: CreateRecorderSessionRequest,
  ) =>
    request<RecorderSession>(recorderPath(organizationId, projectId, applicationId), {
      method: "POST",
      actorId,
      body,
    }),
  recorderCommand: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    command: "pause" | "resume" | "stop",
  ) =>
    request<RecorderSession>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/${command}`,
      { method: "POST", actorId },
    ),
  captureRecorderAuthState: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
  ) =>
    request<{ authState: string }>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/auth-state`,
      { method: "POST", actorId },
    ),
  navigateRecorderSession: (
    actorId: string,
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
    url: string,
  ) =>
    request<RecorderSession>(
      `${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/navigate`,
      { method: "POST", actorId, body: { url } },
    ),
  recorderEventSocketUrl: (
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
  ) => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const path = `${apiRoot}${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/events`;
    return `${protocol}//${window.location.host}${path}`;
  },
  recorderLiveSocketUrl: (
    organizationId: string,
    projectId: string,
    applicationId: string,
    sessionId: string,
  ) => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const path = `${apiRoot}${recorderPath(organizationId, projectId, applicationId)}/${sessionId}/live`;
    return `${protocol}//${window.location.host}${path}`;
  },
};

export function parseRecorderEvent(value: string): RecorderEvent | null {
  try {
    return JSON.parse(value) as RecorderEvent;
  } catch {
    return null;
  }
}

export function parseRecorderLiveMessage(value: string): RecorderLiveServerMessage | null {
  try {
    return JSON.parse(value) as RecorderLiveServerMessage;
  } catch {
    return null;
  }
}
