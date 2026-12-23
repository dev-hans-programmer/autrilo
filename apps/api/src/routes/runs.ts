import {
  identifierSchema,
  runListQuerySchema,
  saveRunConfigurationRequestSchema,
  triggerRunRequestSchema,
} from "@autrilo/contracts";
import {
  DomainError,
  type RunOutboxDispatcher,
  type RunScope,
  type RunService,
} from "@autrilo/domain";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import { Router, type Request } from "express";
import type { SecurityService } from "@autrilo/security";
import { pipeline } from "node:stream/promises";

import type { ArtifactContentReader } from "../artifact-reader.js";
import { mutationContext } from "./control-plane.js";

const tracer = getTracer("@autrilo/api/runs");

export function createRunRouter(
  service: RunService,
  outbox: RunOutboxDispatcher,
  artifactReader?: ArtifactContentReader,
  security?: SecurityService,
): Router {
  const router = Router();
  const collection = "/organizations/:organizationId/projects/:projectId/runs";
  const configurationCollection =
    "/organizations/:organizationId/projects/:projectId/run-configurations";

  router.get(configurationCollection, async (request, response) => {
    const applicationId = identifierSchema.parse(request.query.applicationId);
    response.status(200).json({
      items: await service.listRunConfigurations({ ...runScope(request), applicationId }),
    });
  });

  router.post(configurationCollection, async (request, response) => {
    const input = saveRunConfigurationRequestSchema.parse(request.body);
    const saved = await service.saveRunConfiguration(
      runScope(request),
      {
        applicationId: input.applicationId,
        name: input.name,
        environmentId: input.environmentId,
        workflowId: input.workflowId,
        datasetId: input.datasetId ?? null,
        browser: input.browser,
        authState: input.authState ?? null,
      },
      mutationContext(request),
    );
    response.status(201).json(saved);
  });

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
          "autrilo.organization.id": scope.organizationId,
          "autrilo.project.id": scope.projectId,
          "autrilo.run.id": result.run.id,
          "autrilo.run.created": result.created,
          "autrilo.workflow.version": result.run.workflowVersion,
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

  router.get(`${collection}/:runId/artifacts/:artifactId/content`, async (request, response) => {
    const scope = { ...runScope(request), runId: identifierSchema.parse(request.params.runId) };
    const artifactId = identifierSchema.parse(request.params.artifactId);
    const execution = await service.getRunExecution(scope);
    const artifact = execution.attempts
      .flatMap((attempt) => attempt.artifacts)
      .find((candidate) => candidate.id === artifactId);
    if (!artifact) throw new DomainError("RESOURCE_NOT_FOUND", "Run artifact not found");
    if (!artifactReader) throw new Error("Artifact content reader is not configured");
    if (security) {
      const expires = Number(request.query.expires);
      const signature = typeof request.query.signature === "string" ? request.query.signature : "";
      if (
        !security.artifactSigner.verify(artifactResource(scope, artifactId), expires, signature)
      ) {
        throw new DomainError("AUTHENTICATION_ERROR", "Artifact URL is invalid or expired");
      }
    }

    response.status(200);
    response.setHeader("Content-Type", artifact.contentType);
    response.setHeader("Content-Length", String(artifact.byteSize));
    const disposition = artifact.kind === "download" ? "attachment" : "inline";
    const filename = safeName(artifact.name) + (artifact.kind === "screenshot" ? ".png" : "");
    response.setHeader("Content-Disposition", `${disposition}; filename="${filename}"`);
    response.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    await pipeline(await artifactReader.open(artifact.storageKey), response);
  });

  router.get(`${collection}/:runId/artifacts/:artifactId/access`, async (request, response) => {
    const scope = { ...runScope(request), runId: identifierSchema.parse(request.params.runId) };
    const artifactId = identifierSchema.parse(request.params.artifactId);
    const execution = await service.getRunExecution(scope);
    const artifact = execution.attempts
      .flatMap((attempt) => attempt.artifacts)
      .find((candidate) => candidate.id === artifactId);
    if (!artifact) throw new DomainError("RESOURCE_NOT_FOUND", "Run artifact not found");
    const expires = Math.floor(Date.now() / 1_000) + 300;
    const resource = artifactResource(scope, artifactId);
    const signature = security?.artifactSigner.sign(resource, expires) ?? "development";
    response.redirect(
      302,
      `/api/v1${resource}?expires=${expires}&signature=${encodeURIComponent(signature)}`,
    );
  });

  return router;
}

function artifactResource(scope: RunScope & { runId: string }, artifactId: string): string {
  return `${collectionPath(scope)}/${scope.runId}/artifacts/${artifactId}/content`;
}

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(0, 120) || "artifact";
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
