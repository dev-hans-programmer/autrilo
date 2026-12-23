import { identifierSchema, runListQuerySchema, triggerRunRequestSchema } from "@flits/contracts";
import {
  DomainError,
  type RunOutboxDispatcher,
  type RunScope,
  type RunService,
} from "@flits/domain";
import { getTracer, SpanStatusCode } from "@flits/observability";
import { Router, type Request } from "express";

import { mutationContext } from "./control-plane.js";

const tracer = getTracer("@flits/api/runs");

export function createRunRouter(service: RunService, outbox: RunOutboxDispatcher): Router {
  const router = Router();
  const collection = "/organizations/:organizationId/projects/:projectId/runs";

  router.post(collection, async (request, response) => {
    const scope = runScope(request);
    const input = triggerRunRequestSchema.parse(request.body);
    const idempotencyKey = request.header("idempotency-key")?.trim();
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "The Idempotency-Key header must contain 1 to 200 characters",
      );
    }
    const creation = await tracer.startActiveSpan("run.trigger", async (span) => {
      try {
        const result = await service.triggerRun(
          scope,
          input,
          idempotencyKey,
          mutationContext(request),
        );
        span.setAttributes({
          "flits.organization.id": scope.organizationId,
          "flits.project.id": scope.projectId,
          "flits.run.id": result.run.id,
          "flits.run.created": result.created,
          "flits.workflow.version": result.run.workflowVersion,
        });
        return result;
      } catch (error) {
        span.recordException(error instanceof Error ? error : new Error("Run trigger failed"));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    });
    await outbox.dispatchPending(10);
    response
      .location(`${collectionPath(scope)}/${creation.run.id}`)
      .status(creation.created ? 202 : 200)
      .json(creation);
  });

  router.get(collection, async (request, response) => {
    const scope = runScope(request);
    const query = runListQuerySchema.parse(request.query);
    response
      .status(200)
      .json(await service.listRuns(scope, { limit: query.limit, cursor: query.cursor }));
  });

  router.get(`${collection}/:runId`, async (request, response) => {
    response.status(200).json(
      await service.getRun({
        ...runScope(request),
        runId: identifierSchema.parse(request.params.runId),
      }),
    );
  });

  router.get(`${collection}/:runId/execution`, async (request, response) => {
    response.status(200).json(
      await service.getRunExecution({
        ...runScope(request),
        runId: identifierSchema.parse(request.params.runId),
      }),
    );
  });

  return router;
}

function runScope(request: Request): RunScope {
  return {
    organizationId: identifierSchema.parse(request.params.organizationId),
    projectId: identifierSchema.parse(request.params.projectId),
  };
}

function collectionPath(scope: RunScope): string {
  return `/api/v1/organizations/${scope.organizationId}/projects/${scope.projectId}/runs`;
}
