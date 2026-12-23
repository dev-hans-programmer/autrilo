import {
  createWorkflowRequestSchema,
  identifierSchema,
  publishWorkflowRequestSchema,
  updateWorkflowDraftRequestSchema,
  workflowListQuerySchema,
} from "@autrilo/contracts";
import type { ControlPlaneService, WorkflowIdentity, WorkflowScope } from "@autrilo/domain";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import { Router, type Request } from "express";
import { z } from "zod";

import { mutationContext } from "./control-plane.js";

const tracer = getTracer("@autrilo/api/workflows");
const versionSchema = z.coerce.number().int().positive();

export function createWorkflowRouter(service: ControlPlaneService): Router {
  const router = Router();
  const collection =
    "/organizations/:organizationId/projects/:projectId/applications/:applicationId/workflows";

  router.post(collection, async (request, response) => {
    const scope = workflowScope(request);
    const input = createWorkflowRequestSchema.parse(request.body);
    const workflow = await observed("workflow.validate", scope, () =>
      service.createWorkflow(scope, input, mutationContext(request)),
    );
    response.status(201).json(workflow);
  });

  router.get(collection, async (request, response) => {
    const scope = workflowScope(request);
    const query = workflowListQuerySchema.parse(request.query);
    response.status(200).json(
      await service.listWorkflows(scope, {
        limit: query.limit,
        cursor: query.cursor,
      }),
    );
  });

  router.get(`${collection}/:workflowId`, async (request, response) => {
    response.status(200).json(await service.getWorkflow(workflowIdentity(request)));
  });

  router.put(`${collection}/:workflowId/draft`, async (request, response) => {
    const scope = workflowIdentity(request);
    const input = updateWorkflowDraftRequestSchema.parse(request.body);
    const workflow = await observed("workflow.validate", scope, () =>
      service.updateWorkflowDraft(scope, input, mutationContext(request)),
    );
    response.status(200).json(workflow);
  });

  router.post(`${collection}/:workflowId/publish`, async (request, response) => {
    const scope = workflowIdentity(request);
    const input = publishWorkflowRequestSchema.parse(request.body);
    const publication = await observed("workflow.publish", scope, () =>
      service.publishWorkflow(scope, input, mutationContext(request)),
    );
    response.status(201).json(publication);
  });

  router.get(`${collection}/:workflowId/versions/:version`, async (request, response) => {
    response.status(200).json(
      await service.getWorkflowVersion({
        ...workflowIdentity(request),
        version: versionSchema.parse(request.params.version),
      }),
    );
  });

  return router;
}

function workflowScope(request: Request): WorkflowScope {
  return {
    organizationId: identifierSchema.parse(request.params.organizationId),
    projectId: identifierSchema.parse(request.params.projectId),
    applicationId: identifierSchema.parse(request.params.applicationId),
  };
}

function workflowIdentity(request: Request): WorkflowIdentity {
  return {
    ...workflowScope(request),
    workflowId: identifierSchema.parse(request.params.workflowId),
  };
}

async function observed<T>(
  name: "workflow.validate" | "workflow.publish",
  scope: WorkflowScope & { workflowId?: string | undefined },
  operation: () => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    try {
      span.setAttributes({
        "autrilo.organization.id": scope.organizationId,
        "autrilo.project.id": scope.projectId,
        "autrilo.application.id": scope.applicationId,
        ...(scope.workflowId ? { "autrilo.workflow.id": scope.workflowId } : {}),
      });
      return await operation();
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error(`${name} failed`));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}
