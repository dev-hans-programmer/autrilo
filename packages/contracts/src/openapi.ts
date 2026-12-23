import { z } from "zod";

import {
  applicationListQuerySchema,
  applicationListResponseSchema,
  applicationRegistrationSchema,
  createEnvironmentRequestSchema,
  createOrganizationRequestSchema,
  createProjectRequestSchema,
  environmentSchema,
  organizationSchema,
  projectSchema,
  registerApplicationRequestSchema,
} from "./control-plane.js";
import { apiErrorSchema } from "./errors.js";
import { healthResponseSchema } from "./health.js";
import {
  createWorkflowRequestSchema,
  publishWorkflowRequestSchema,
  updateWorkflowDraftRequestSchema,
  workflowListResponseSchema,
  workflowPublicationSchema,
  workflowSchema,
  workflowVersionSchema,
} from "./workflows.js";

const schema = (value: z.ZodType) => z.toJSONSchema(value, { target: "draft-7" });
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
  name: "x-flits-actor-id",
  in: "header",
  required: true,
  schema: { type: "string", minLength: 1 },
  description: "Temporary actor identity boundary; replaced by authenticated identity later.",
};
const organizationId = pathParameter("organizationId");
const projectId = pathParameter("projectId");
const applicationId = pathParameter("applicationId");
const workflowId = pathParameter("workflowId");
const versionParameter = {
  name: "version",
  in: "path",
  required: true,
  schema: { type: "integer", minimum: 1 },
} as const;

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "Flits Control Plane API",
    version: "0.3.0",
    description: "Tenant-scoped application registration and workflow authoring.",
  },
  servers: [{ url: "/api/v1" }],
  paths: {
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
  },
  components: {
    schemas: {
      ApiError: schema(apiErrorSchema),
      HealthResponse: schema(healthResponseSchema),
      CreateOrganizationRequest: schema(createOrganizationRequestSchema),
      Organization: schema(organizationSchema),
      CreateProjectRequest: schema(createProjectRequestSchema),
      Project: schema(projectSchema),
      RegisterApplicationRequest: schema(registerApplicationRequestSchema),
      ApplicationRegistration: schema(applicationRegistrationSchema),
      ApplicationListQuery: schema(applicationListQuerySchema),
      ApplicationListResponse: schema(applicationListResponseSchema),
      CreateEnvironmentRequest: schema(createEnvironmentRequestSchema),
      Environment: schema(environmentSchema),
      CreateWorkflowRequest: schema(createWorkflowRequestSchema),
      UpdateWorkflowDraftRequest: schema(updateWorkflowDraftRequestSchema),
      PublishWorkflowRequest: schema(publishWorkflowRequestSchema),
      Workflow: schema(workflowSchema),
      WorkflowVersion: schema(workflowVersionSchema),
      WorkflowPublication: schema(workflowPublicationSchema),
      WorkflowListResponse: schema(workflowListResponseSchema),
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
