import { z } from "zod";

import {
  applicationListQuerySchema,
  applicationListResponseSchema,
  applicationRegistrationSchema,
  createEnvironmentRequestSchema,
  createOrganizationRequestSchema,
  createProjectRequestSchema,
  environmentSchema,
  environmentListResponseSchema,
  organizationListResponseSchema,
  organizationSchema,
  projectListResponseSchema,
  projectSchema,
  registerApplicationRequestSchema,
} from "./control-plane.js";
import { apiErrorSchema } from "./errors.js";
import { healthResponseSchema } from "./health.js";
import {
  createDatasetRequestSchema,
  datasetListResponseSchema,
  datasetPublicationSchema,
  datasetSchema,
  datasetVersionSchema,
  publishDatasetRequestSchema,
  updateDatasetDraftRequestSchema,
} from "./datasets.js";
import {
  createWorkflowRequestSchema,
  publishWorkflowRequestSchema,
  updateWorkflowDraftRequestSchema,
  workflowListResponseSchema,
  workflowPublicationSchema,
  workflowSchema,
  workflowVersionSchema,
} from "./workflows.js";
import {
  runCreationSchema,
  runExecutionDetailsSchema,
  runListResponseSchema,
  runManifestSchema,
  runConfigurationListResponseSchema,
  runConfigurationSchema,
  saveRunConfigurationRequestSchema,
  runSchema,
  runSnapshotSchema,
  triggerRunRequestSchema,
} from "./runs.js";
import {
  commitRecorderWorkflowRequestSchema,
  createRecorderSessionRequestSchema,
  navigateRecorderSessionRequestSchema,
  previewRecorderWorkflowRequestSchema,
  recorderEventSchema,
  recorderSessionListResponseSchema,
  recorderSessionSchema,
  recorderWorkflowPreviewSchema,
  recordedStepListResponseSchema,
  recordedStepSchema,
  updateRecordedStepsRequestSchema,
} from "./recorder.js";
import {
  authResponseSchema,
  createInvitationRequestSchema,
  invitationCreatedSchema,
  invitationMetadataSchema,
  invitationPreviewSchema,
  loginRequestSchema,
  registerRequestSchema,
  sessionResponseSchema,
  retentionPolicyRequestSchema,
  retentionPolicySchema,
  vaultSecretMetadataSchema,
  putSecretRequestSchema,
} from "./security.js";

const schema = (value: z.ZodType) => z.toJSONSchema(value, { target: "draft-7" });
const authStateResponseSchema = z.object({ authState: z.string() });
const invitationTokenRequestSchema = z.object({ token: z.string().min(32).max(500) });
const invitationAcceptResponseSchema = z.object({ organizationId: z.uuid() });
const invitationListResponseSchema = z.object({ items: z.array(invitationMetadataSchema) });
const rotateInvitationRequestSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
const reference = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const jsonContent = (name: string) => ({
  "application/json": { schema: reference(name) },
});
const response = (description: string, name: string) => ({
  description,
  content: jsonContent(name),
});
const requestBody = (name: string) => ({
  required: true,
  content: jsonContent(name),
});
const actorHeader = {
  name: "x-csrf-token",
  in: "header",
  required: true,
  schema: { type: "string", minLength: 1 },
  description: "Double-submit CSRF token required for cookie-authenticated mutations.",
};
const organizationId = pathParameter("organizationId");
const projectId = pathParameter("projectId");
const applicationId = pathParameter("applicationId");
const workflowId = pathParameter("workflowId");
const datasetId = pathParameter("datasetId");
const runId = pathParameter("runId");
const artifactId = pathParameter("artifactId");
const sessionId = pathParameter("sessionId");
const invitationId = pathParameter("invitationId");
const idempotencyHeader = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: { type: "string", minLength: 1, maxLength: 200 },
  description: "A caller-generated key that makes run submission safe to retry.",
} as const;
const versionParameter = {
  name: "version",
  in: "path",
  required: true,
  schema: { type: "integer", minimum: 1 },
} as const;

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "Autrilo Control Plane API",
    version: "0.15.0",
    description:
      "UI-ready tenant discovery, authoring, orchestration and browser execution results.",
  },
  servers: [{ url: "/api/v1" }],
  paths: {
    "/auth/register": {
      post: {
        operationId: "register",
        tags: ["Identity"],
        requestBody: requestBody("RegisterRequest"),
        responses: {
          "201": response("Registered and signed in", "AuthResponse"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/auth/login": {
      post: {
        operationId: "login",
        tags: ["Identity"],
        requestBody: requestBody("LoginRequest"),
        responses: {
          "200": response("Signed in", "AuthResponse"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/auth/session": {
      get: {
        operationId: "getSession",
        tags: ["Identity"],
        security: [{ sessionCookie: [] }],
        responses: {
          "200": response("Current session", "SessionResponse"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/invitations/preview": {
      post: {
        operationId: "previewInvitation",
        tags: ["Identity"],
        requestBody: requestBody("InvitationTokenRequest"),
        responses: {
          "200": response("Invitation preview", "InvitationPreview"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/invitations/accept": {
      post: {
        operationId: "acceptInvitation",
        tags: ["Identity"],
        security: [{ sessionCookie: [] }],
        parameters: [actorHeader],
        requestBody: requestBody("InvitationTokenRequest"),
        responses: {
          "200": response("Invitation accepted", "InvitationAcceptResponse"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/health/ready": {
      get: {
        operationId: "getReadiness",
        tags: ["System"],
        responses: {
          "200": response("Ready", "HealthResponse"),
          "503": response("Degraded", "HealthResponse"),
        },
      },
    },
    "/organizations": {
      get: {
        operationId: "listOrganizations",
        tags: ["Organizations"],
        parameters: [
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Organization page", "OrganizationListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "createOrganization",
        tags: ["Organizations"],
        parameters: [actorHeader],
        requestBody: requestBody("CreateOrganizationRequest"),
        responses: {
          "201": response("Created", "Organization"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects": {
      get: {
        operationId: "listProjects",
        tags: ["Projects"],
        parameters: [
          organizationId,
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Project page", "ProjectListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "createProject",
        tags: ["Projects"],
        parameters: [actorHeader, organizationId],
        requestBody: requestBody("CreateProjectRequest"),
        responses: {
          "201": response("Created", "Project"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/invitations": {
      get: {
        operationId: "listInvitations",
        tags: ["Organizations"],
        security: [{ sessionCookie: [] }],
        parameters: [organizationId],
        responses: {
          "200": response("Organization invitations", "InvitationListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "createInvitation",
        tags: ["Organizations"],
        security: [{ sessionCookie: [] }],
        parameters: [actorHeader, organizationId],
        requestBody: requestBody("CreateInvitationRequest"),
        responses: {
          "201": response("Invitation created", "InvitationCreated"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/invitations/{invitationId}/rotate": {
      post: {
        operationId: "rotateInvitation",
        tags: ["Organizations"],
        security: [{ sessionCookie: [] }],
        parameters: [actorHeader, organizationId, invitationId],
        requestBody: requestBody("RotateInvitationRequest"),
        responses: {
          "200": response("Invitation rotated", "InvitationCreated"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/invitations/{invitationId}": {
      delete: {
        operationId: "revokeInvitation",
        tags: ["Organizations"],
        security: [{ sessionCookie: [] }],
        parameters: [actorHeader, organizationId, invitationId],
        responses: {
          "204": { description: "Invitation revoked" },
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/applications": {
      get: {
        operationId: "listApplications",
        tags: ["Applications"],
        parameters: [
          organizationId,
          projectId,
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Application page", "ApplicationListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "registerApplication",
        tags: ["Applications"],
        parameters: [actorHeader, organizationId, projectId],
        requestBody: requestBody("RegisterApplicationRequest"),
        responses: {
          "201": response("Registered", "ApplicationRegistration"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}": {
      get: {
        operationId: "getApplication",
        tags: ["Applications"],
        parameters: [organizationId, projectId, applicationId],
        responses: {
          "200": response("Application", "ApplicationRegistration"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/environments":
      {
        get: {
          operationId: "listEnvironments",
          tags: ["Environments"],
          parameters: [
            organizationId,
            projectId,
            applicationId,
            queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
            queryParameter("cursor", { type: "string" }),
          ],
          responses: {
            "200": response("Environment page", "EnvironmentListResponse"),
            default: response("Error", "ApiError"),
          },
        },
        post: {
          operationId: "createEnvironment",
          tags: ["Environments"],
          parameters: [actorHeader, organizationId, projectId, applicationId],
          requestBody: requestBody("CreateEnvironmentRequest"),
          responses: {
            "201": response("Created", "Environment"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/commit":
      {
        post: {
          operationId: "commitRecorderWorkflow",
          tags: ["Recorder"],
          parameters: [actorHeader, organizationId, projectId, applicationId, sessionId],
          requestBody: requestBody("CommitRecorderWorkflowRequest"),
          responses: {
            "200": response("Previously committed workflow", "Workflow"),
            "201": response("Created workflow draft", "Workflow"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/preview":
      {
        post: {
          operationId: "previewRecorderWorkflow",
          tags: ["Recorder"],
          parameters: [actorHeader, organizationId, projectId, applicationId, sessionId],
          requestBody: requestBody("PreviewRecorderWorkflowRequest"),
          responses: {
            "200": response("Compiled workflow preview", "RecorderWorkflowPreview"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/assertion-picker":
      {
        post: recorderCommandOperation("startRecorderAssertionPicker"),
        delete: recorderCommandOperation("cancelRecorderAssertionPicker"),
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/auth-state":
      {
        post: {
          operationId: "captureRecorderAuthState",
          tags: ["Recorder"],
          parameters: [actorHeader, organizationId, projectId, applicationId, sessionId],
          responses: {
            "201": response("Encrypted authentication state", "AuthStateResponse"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/workflows": {
      get: {
        operationId: "listWorkflows",
        tags: ["Workflows"],
        parameters: [
          organizationId,
          projectId,
          applicationId,
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Workflow page", "WorkflowListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "createWorkflow",
        tags: ["Workflows"],
        parameters: [actorHeader, organizationId, projectId, applicationId],
        requestBody: requestBody("CreateWorkflowRequest"),
        responses: {
          "201": response("Created", "Workflow"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions":
      {
        get: {
          operationId: "listRecorderSessions",
          tags: ["Recorder"],
          parameters: [organizationId, projectId, applicationId],
          responses: {
            "200": response("Recorder sessions", "RecorderSessionListResponse"),
            default: response("Error", "ApiError"),
          },
        },
        post: {
          operationId: "createRecorderSession",
          tags: ["Recorder"],
          parameters: [actorHeader, organizationId, projectId, applicationId],
          requestBody: requestBody("CreateRecorderSessionRequest"),
          responses: {
            "201": response("Recorder session started", "RecorderSession"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}":
      {
        get: {
          operationId: "getRecorderSession",
          tags: ["Recorder"],
          parameters: [organizationId, projectId, applicationId, sessionId],
          responses: {
            "200": response("Recorder session", "RecorderSession"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/steps":
      {
        get: {
          operationId: "listRecordedSteps",
          tags: ["Recorder"],
          parameters: [organizationId, projectId, applicationId, sessionId],
          responses: {
            "200": response("Recorded steps", "RecordedStepListResponse"),
            default: response("Error", "ApiError"),
          },
        },
        put: {
          operationId: "updateRecordedSteps",
          tags: ["Recorder"],
          parameters: [actorHeader, organizationId, projectId, applicationId, sessionId],
          requestBody: requestBody("UpdateRecordedStepsRequest"),
          responses: {
            "200": response("Updated recorder draft", "RecordedStepListResponse"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/navigate":
      recorderCommandPath("navigateRecorderSession", "NavigateRecorderSessionRequest"),
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/pause":
      recorderCommandPath("pauseRecorderSession"),
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/resume":
      recorderCommandPath("resumeRecorderSession"),
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/recorder-sessions/{sessionId}/stop":
      recorderCommandPath("stopRecorderSession"),
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/workflows/{workflowId}":
      {
        get: {
          operationId: "getWorkflow",
          tags: ["Workflows"],
          parameters: [organizationId, projectId, applicationId, workflowId],
          responses: {
            "200": response("Workflow", "Workflow"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/workflows/{workflowId}/draft":
      {
        put: {
          operationId: "updateWorkflowDraft",
          tags: ["Workflows"],
          parameters: [actorHeader, organizationId, projectId, applicationId, workflowId],
          requestBody: requestBody("UpdateWorkflowDraftRequest"),
          responses: {
            "200": response("Updated", "Workflow"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/workflows/{workflowId}/publish":
      {
        post: {
          operationId: "publishWorkflow",
          tags: ["Workflows"],
          parameters: [actorHeader, organizationId, projectId, applicationId, workflowId],
          requestBody: requestBody("PublishWorkflowRequest"),
          responses: {
            "201": response("Published", "WorkflowPublication"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/applications/{applicationId}/workflows/{workflowId}/versions/{version}":
      {
        get: {
          operationId: "getWorkflowVersion",
          tags: ["Workflows"],
          parameters: [organizationId, projectId, applicationId, workflowId, versionParameter],
          responses: {
            "200": response("Published workflow", "WorkflowPublication"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/datasets": {
      get: {
        operationId: "listDatasets",
        tags: ["Datasets"],
        parameters: [
          organizationId,
          projectId,
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Dataset page", "DatasetListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "createDataset",
        tags: ["Datasets"],
        parameters: [actorHeader, organizationId, projectId],
        requestBody: requestBody("CreateDatasetRequest"),
        responses: {
          "201": response("Created", "Dataset"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/datasets/{datasetId}": {
      get: {
        operationId: "getDataset",
        tags: ["Datasets"],
        parameters: [organizationId, projectId, datasetId],
        responses: {
          "200": response("Dataset", "Dataset"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/datasets/{datasetId}/draft": {
      put: {
        operationId: "updateDatasetDraft",
        tags: ["Datasets"],
        parameters: [actorHeader, organizationId, projectId, datasetId],
        requestBody: requestBody("UpdateDatasetDraftRequest"),
        responses: {
          "200": response("Updated", "Dataset"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/datasets/{datasetId}/publish": {
      post: {
        operationId: "publishDataset",
        tags: ["Datasets"],
        parameters: [actorHeader, organizationId, projectId, datasetId],
        requestBody: requestBody("PublishDatasetRequest"),
        responses: {
          "201": response("Published", "DatasetPublication"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/datasets/{datasetId}/versions/{version}":
      {
        get: {
          operationId: "getDatasetVersion",
          tags: ["Datasets"],
          parameters: [organizationId, projectId, datasetId, versionParameter],
          responses: {
            "200": response("Published dataset", "DatasetPublication"),
            default: response("Error", "ApiError"),
          },
        },
      },
    "/organizations/{organizationId}/projects/{projectId}/runs": {
      get: {
        operationId: "listRuns",
        tags: ["Runs"],
        parameters: [
          organizationId,
          projectId,
          queryParameter("limit", { type: "integer", minimum: 1, maximum: 100 }),
          queryParameter("cursor", { type: "string" }),
        ],
        responses: {
          "200": response("Run page", "RunListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "triggerRun",
        tags: ["Runs"],
        parameters: [actorHeader, idempotencyHeader, organizationId, projectId],
        requestBody: requestBody("TriggerRunRequest"),
        responses: {
          "200": response("Existing idempotent run", "RunCreation"),
          "202": response("Run accepted for dispatch", "RunCreation"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/run-configurations": {
      get: {
        operationId: "listRunConfigurations",
        tags: ["Runs"],
        parameters: [
          organizationId,
          projectId,
          queryParameter("applicationId", { type: "string", format: "uuid" }),
        ],
        responses: {
          "200": response("Saved run configurations", "RunConfigurationListResponse"),
          default: response("Error", "ApiError"),
        },
      },
      post: {
        operationId: "saveRunConfiguration",
        tags: ["Runs"],
        parameters: [actorHeader, organizationId, projectId],
        requestBody: requestBody("SaveRunConfigurationRequest"),
        responses: {
          "201": response("Saved run configuration", "RunConfiguration"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/runs/{runId}": {
      get: {
        operationId: "getRun",
        tags: ["Runs"],
        parameters: [organizationId, projectId, runId],
        responses: {
          "200": response("Run and immutable execution snapshot", "RunCreation"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/runs/{runId}/execution": {
      get: {
        operationId: "getRunExecution",
        tags: ["Runs"],
        parameters: [organizationId, projectId, runId],
        responses: {
          "200": response("Run attempts, steps and artifacts", "RunExecutionDetails"),
          default: response("Error", "ApiError"),
        },
      },
    },
    "/organizations/{organizationId}/projects/{projectId}/runs/{runId}/artifacts/{artifactId}/content":
      {
        get: {
          operationId: "getRunArtifactContent",
          tags: ["Runs"],
          parameters: [organizationId, projectId, runId, artifactId],
          responses: {
            "200": {
              description: "Immutable screenshot or downloaded-file content",
              content: {
                "application/octet-stream": { schema: { type: "string", format: "binary" } },
              },
            },
            default: response("Error", "ApiError"),
          },
        },
      },
  },
  components: {
    securitySchemes: {
      sessionCookie: { type: "apiKey", in: "cookie", name: "autrilo_session" },
    },
    schemas: {
      ApiError: schema(apiErrorSchema),
      HealthResponse: schema(healthResponseSchema),
      CreateOrganizationRequest: schema(createOrganizationRequestSchema),
      Organization: schema(organizationSchema),
      OrganizationListResponse: schema(organizationListResponseSchema),
      CreateProjectRequest: schema(createProjectRequestSchema),
      Project: schema(projectSchema),
      ProjectListResponse: schema(projectListResponseSchema),
      RegisterApplicationRequest: schema(registerApplicationRequestSchema),
      ApplicationRegistration: schema(applicationRegistrationSchema),
      ApplicationListQuery: schema(applicationListQuerySchema),
      ApplicationListResponse: schema(applicationListResponseSchema),
      CreateEnvironmentRequest: schema(createEnvironmentRequestSchema),
      Environment: schema(environmentSchema),
      EnvironmentListResponse: schema(environmentListResponseSchema),
      CreateWorkflowRequest: schema(createWorkflowRequestSchema),
      UpdateWorkflowDraftRequest: schema(updateWorkflowDraftRequestSchema),
      PublishWorkflowRequest: schema(publishWorkflowRequestSchema),
      Workflow: schema(workflowSchema),
      WorkflowVersion: schema(workflowVersionSchema),
      WorkflowPublication: schema(workflowPublicationSchema),
      WorkflowListResponse: schema(workflowListResponseSchema),
      CreateDatasetRequest: schema(createDatasetRequestSchema),
      UpdateDatasetDraftRequest: schema(updateDatasetDraftRequestSchema),
      PublishDatasetRequest: schema(publishDatasetRequestSchema),
      Dataset: schema(datasetSchema),
      DatasetVersion: schema(datasetVersionSchema),
      DatasetPublication: schema(datasetPublicationSchema),
      DatasetListResponse: schema(datasetListResponseSchema),
      TriggerRunRequest: schema(triggerRunRequestSchema),
      Run: schema(runSchema),
      RunManifest: schema(runManifestSchema),
      RunSnapshot: schema(runSnapshotSchema),
      RunCreation: schema(runCreationSchema),
      RunListResponse: schema(runListResponseSchema),
      RunExecutionDetails: schema(runExecutionDetailsSchema),
      SaveRunConfigurationRequest: schema(saveRunConfigurationRequestSchema),
      RunConfiguration: schema(runConfigurationSchema),
      RunConfigurationListResponse: schema(runConfigurationListResponseSchema),
      AuthStateResponse: schema(authStateResponseSchema),
      CreateRecorderSessionRequest: schema(createRecorderSessionRequestSchema),
      NavigateRecorderSessionRequest: schema(navigateRecorderSessionRequestSchema),
      RecorderSession: schema(recorderSessionSchema),
      RecorderSessionListResponse: schema(recorderSessionListResponseSchema),
      RecorderEvent: schema(recorderEventSchema),
      RecordedStep: schema(recordedStepSchema),
      RecordedStepListResponse: schema(recordedStepListResponseSchema),
      UpdateRecordedStepsRequest: schema(updateRecordedStepsRequestSchema),
      CommitRecorderWorkflowRequest: schema(commitRecorderWorkflowRequestSchema),
      PreviewRecorderWorkflowRequest: schema(previewRecorderWorkflowRequestSchema),
      RecorderWorkflowPreview: schema(recorderWorkflowPreviewSchema),
      RegisterRequest: schema(registerRequestSchema),
      LoginRequest: schema(loginRequestSchema),
      AuthResponse: schema(authResponseSchema),
      SessionResponse: schema(sessionResponseSchema),
      InvitationTokenRequest: schema(invitationTokenRequestSchema),
      InvitationAcceptResponse: schema(invitationAcceptResponseSchema),
      CreateInvitationRequest: schema(createInvitationRequestSchema),
      InvitationMetadata: schema(invitationMetadataSchema),
      InvitationPreview: schema(invitationPreviewSchema),
      InvitationCreated: schema(invitationCreatedSchema),
      InvitationListResponse: schema(invitationListResponseSchema),
      RotateInvitationRequest: schema(rotateInvitationRequestSchema),
      PutSecretRequest: schema(putSecretRequestSchema),
      VaultSecretMetadata: schema(vaultSecretMetadataSchema),
      RetentionPolicyRequest: schema(retentionPolicyRequestSchema),
      RetentionPolicy: schema(retentionPolicySchema),
    },
  },
} as const;

function pathParameter(name: string) {
  return {
    name,
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  } as const;
}

function queryParameter(name: string, valueSchema: Record<string, unknown>) {
  return { name, in: "query", required: false, schema: valueSchema } as const;
}

function recorderCommandPath(operationId: string, bodySchema?: string) {
  return { post: recorderCommandOperation(operationId, bodySchema) } as const;
}

function recorderCommandOperation(operationId: string, bodySchema?: string) {
  return {
    operationId,
    tags: ["Recorder"],
    parameters: [actorHeader, organizationId, projectId, applicationId, sessionId],
    ...(bodySchema ? { requestBody: requestBody(bodySchema) } : {}),
    responses: {
      "200": response("Recorder session updated", "RecorderSession"),
      default: response("Error", "ApiError"),
    },
  } as const;
}
