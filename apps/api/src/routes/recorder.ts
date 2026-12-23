import {
  commitRecorderWorkflowRequestSchema,
  createRecorderSessionRequestSchema,
  identifierSchema,
  navigateRecorderSessionRequestSchema,
  previewRecorderWorkflowRequestSchema,
  updateRecordedStepsRequestSchema,
} from "@autrilo/contracts";
import { DomainError, type ControlPlaneService } from "@autrilo/domain";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import {
  RecorderSessionError,
  RecorderCompilationError,
  type RecorderScope,
  type RecorderSessionManager,
} from "@autrilo/recorder";
import { Router, type Request } from "express";

import { mutationContext } from "./control-plane.js";

const tracer = getTracer("@autrilo/api/recorder");

export function createRecorderRouter(
  controlPlane: ControlPlaneService,
  sessions: RecorderSessionManager,
): Router {
  const router = Router();
  const collectionPath =
    "/organizations/:organizationId/projects/:projectId/applications/:applicationId/recorder-sessions";

  router.get(collectionPath, (request, response) => {
    response.status(200).json({ items: sessions.list(scopeFrom(request)) });
  });

  router.post(collectionPath, async (request, response) => {
    const scope = scopeFrom(request);
    const input = createRecorderSessionRequestSchema.parse(request.body);
    const context = mutationContext(request);
    const registration = await controlPlane.getApplication(scope);
    const environment = input.environmentId
      ? await controlPlane.getEnvironment({ ...scope, environmentId: input.environmentId })
      : undefined;
    const startUrl =
      input.startUrl ?? environment?.baseUrl ?? registration.version.allowedDomains[0];
    if (!startUrl) {
      throw new DomainError("VALIDATION_ERROR", "A start URL or application domain is required");
    }

    const session = await observed("recorder.session.start", scope, async () => {
      try {
        return await sessions.start({
          ...scope,
          ...(environment ? { environmentId: environment.id } : {}),
          startUrl,
          allowedOrigins: registration.version.allowedDomains,
          viewport: input.viewport,
          createdBy: context.actorId,
        });
      } catch (error) {
        throw mapRecorderError(error);
      }
    });
    response.status(201).json(session);
  });

  router.get(`${collectionPath}/:sessionId`, (request, response) => {
    response
      .status(200)
      .json(requireSession(sessions, scopeFrom(request), request.params.sessionId));
  });

  router.get(`${collectionPath}/:sessionId/events`, (request, response) => {
    const sessionId = identifierSchema.parse(request.params.sessionId);
    requireSession(sessions, scopeFrom(request), sessionId);
    response.status(200).json({ items: sessions.events(sessionId) });
  });

  router.get(`${collectionPath}/:sessionId/steps`, (request, response) => {
    const sessionId = identifierSchema.parse(request.params.sessionId);
    const session = requireSession(sessions, scopeFrom(request), sessionId);
    response.status(200).json({ items: sessions.steps(sessionId), revision: session.stepRevision });
  });

  router.put(`${collectionPath}/:sessionId/steps`, (request, response) => {
    mutationContext(request);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    const input = updateRecordedStepsRequestSchema.parse(request.body);
    try {
      const draft = sessions.updateSteps(scope, sessionId, input.expectedRevision, input.steps);
      if (!draft) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      response.status(200).json(draft);
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  router.post(`${collectionPath}/:sessionId/commit`, async (request, response) => {
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    const input = commitRecorderWorkflowRequestSchema.parse(request.body);
    const context = mutationContext(request);
    let commitReserved = false;
    try {
      const definition = sessions.beginCommit(scope, sessionId, input.expectedRevision);
      if (!definition) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      const session = requireSession(sessions, scope, sessionId);
      if (session.committedWorkflowId) {
        const workflow = await controlPlane.getWorkflow({
          ...scope,
          workflowId: session.committedWorkflowId,
        });
        response.status(200).json(workflow);
        return;
      }
      commitReserved = true;
      const workflow = await observed("recorder.workflow.commit", scope, () =>
        controlPlane.createWorkflow(
          scope,
          { name: input.name, slug: input.slug, definition },
          context,
        ),
      );
      sessions.markCommitted(scope, sessionId, input.expectedRevision, workflow.id);
      response.status(201).json(workflow);
    } catch (error) {
      if (commitReserved) sessions.releaseCommit(scope, sessionId, input.expectedRevision);
      throw mapRecorderError(error);
    }
  });

  router.post(`${collectionPath}/:sessionId/preview`, async (request, response) => {
    mutationContext(request);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    const input = previewRecorderWorkflowRequestSchema.parse(request.body);
    try {
      const definition = await observed("recorder.workflow.preview", scope, async () =>
        sessions.compile(scope, sessionId, input.expectedRevision),
      );
      if (!definition) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      const pages = new Set(definition.steps.map((step) => step.context?.pageId ?? "page-1"));
      const frames = new Set(
        definition.steps
          .map((step) => step.context?.frame)
          .filter(Boolean)
          .map((frame) => `${frame?.name}\u0000${frame?.url}`),
      );
      response.status(200).json({
        definition,
        summary: {
          stepCount: definition.steps.length,
          assertionCount: definition.steps.filter((step) => step.type.startsWith("assert")).length,
          pageCount: pages.size,
          frameCount: frames.size,
        },
      });
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  router.post(`${collectionPath}/:sessionId/assertion-picker`, async (request, response) => {
    mutationContext(request);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    try {
      const session = await observed("recorder.assertion_picker.start", scope, () =>
        sessions.startAssertionPicker(scope, sessionId),
      );
      if (!session) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      response.status(200).json(session);
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  router.delete(`${collectionPath}/:sessionId/assertion-picker`, async (request, response) => {
    mutationContext(request);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    try {
      const session = await observed("recorder.assertion_picker.cancel", scope, () =>
        sessions.cancelAssertionPicker(scope, sessionId),
      );
      if (!session) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      response.status(200).json(session);
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  router.post(`${collectionPath}/:sessionId/pause`, async (request, response) => {
    mutationContext(request);
    response
      .status(200)
      .json(await command(sessions, scopeFrom(request), request.params.sessionId, "pause"));
  });

  router.post(`${collectionPath}/:sessionId/resume`, async (request, response) => {
    mutationContext(request);
    response
      .status(200)
      .json(await command(sessions, scopeFrom(request), request.params.sessionId, "resume"));
  });

  router.post(`${collectionPath}/:sessionId/navigate`, async (request, response) => {
    mutationContext(request);
    const { url } = navigateRecorderSessionRequestSchema.parse(request.body);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    try {
      const session = await sessions.navigate(scope, sessionId, url);
      if (!session) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      response.status(200).json(session);
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  router.post(`${collectionPath}/:sessionId/stop`, async (request, response) => {
    mutationContext(request);
    response
      .status(200)
      .json(await command(sessions, scopeFrom(request), request.params.sessionId, "stop"));
  });

  router.post(`${collectionPath}/:sessionId/auth-state`, async (request, response) => {
    mutationContext(request);
    const scope = scopeFrom(request);
    const sessionId = identifierSchema.parse(request.params.sessionId);
    try {
      const authState = await sessions.captureAuthState(scope, sessionId);
      if (!authState) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
      response.status(201).json({ authState });
    } catch (error) {
      throw mapRecorderError(error);
    }
  });

  return router;
}

function scopeFrom(request: Request): RecorderScope {
  return {
    organizationId: identifierSchema.parse(request.params.organizationId),
    projectId: identifierSchema.parse(request.params.projectId),
    applicationId: identifierSchema.parse(request.params.applicationId),
  };
}

function requireSession(
  sessions: RecorderSessionManager,
  scope: RecorderScope,
  rawSessionId: string | undefined,
) {
  const session = sessions.get(scope, identifierSchema.parse(rawSessionId));
  if (!session) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
  return session;
}

async function command(
  sessions: RecorderSessionManager,
  scope: RecorderScope,
  rawSessionId: string | undefined,
  name: "pause" | "resume" | "stop",
) {
  const sessionId = identifierSchema.parse(rawSessionId);
  try {
    const session = await sessions[name](scope, sessionId);
    if (!session) throw new DomainError("RESOURCE_NOT_FOUND", "Recorder session not found");
    return session;
  } catch (error) {
    throw mapRecorderError(error);
  }
}

function mapRecorderError(error: unknown): unknown {
  if (error instanceof RecorderCompilationError) {
    return new DomainError("VALIDATION_ERROR", error.message, { issues: error.issues });
  }
  if (!(error instanceof RecorderSessionError)) return error;
  if (
    error.code === "CAPACITY_EXCEEDED" ||
    error.code === "INVALID_STATE" ||
    error.code === "REVISION_CONFLICT"
  ) {
    return new DomainError("CONFLICT", error.message);
  }
  return new DomainError("VALIDATION_ERROR", error.message);
}

async function observed<T>(
  name: string,
  scope: RecorderScope,
  operation: () => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttributes({
      "autrilo.organization.id": scope.organizationId,
      "autrilo.project.id": scope.projectId,
      "autrilo.application.id": scope.applicationId,
    });
    try {
      return await operation();
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error("Recorder operation failed"));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}
