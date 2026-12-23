import {
  applicationListQuerySchema,
  createEnvironmentRequestSchema,
  createOrganizationRequestSchema,
  createProjectRequestSchema,
  identifierSchema,
  registerApplicationRequestSchema,
} from "@autrilo/contracts";
import { DomainError, type ControlPlaneService, type MutationContext } from "@autrilo/domain";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import type { SecurityService } from "@autrilo/security";
import { Router, type Request } from "express";

const tracer = getTracer("@autrilo/api/control-plane");

export function createControlPlaneRouter(
  service: ControlPlaneService,
  security?: SecurityService,
): Router {
  const router = Router();

  router.get("/organizations", async (request, response) => {
    const query = applicationListQuerySchema.parse(request.query);
    if (security && request.principal) {
      response
        .status(200)
        .json({ items: await security.listOrganizations(request.principal.user.id) });
      return;
    }
    response.status(200).json(
      await service.listOrganizations({
        limit: query.limit,
        cursor: query.cursor,
      }),
    );
  });

  router.post("/organizations", async (request, response) => {
    const organization = await service.createOrganization(
      createOrganizationRequestSchema.parse(request.body),
      mutationContext(request),
    );
    if (security && request.principal) {
      await security.addOrganizationOwner(organization.id, request.principal.user.id);
    }
    response.status(201).json(organization);
  });

  router.post("/organizations/:organizationId/projects", async (request, response) => {
    const organizationId = identifierSchema.parse(request.params.organizationId);
    const project = await service.createProject(
      organizationId,
      createProjectRequestSchema.parse(request.body),
      mutationContext(request),
    );
    response.status(201).json(project);
  });

  router.get("/organizations/:organizationId/projects", async (request, response) => {
    const organizationId = identifierSchema.parse(request.params.organizationId);
    const query = applicationListQuerySchema.parse(request.query);
    const page = await service.listProjects(organizationId, {
      limit: query.limit,
      cursor: query.cursor,
    });
    if (security && request.principal) {
      const allowed = await security.listAccessibleProjectIds(
        organizationId,
        request.principal.user.id,
      );
      response
        .status(200)
        .json(
          allowed === null
            ? page
            : { ...page, items: page.items.filter((item) => allowed.includes(item.id)) },
        );
      return;
    }
    response.status(200).json(page);
  });

  router.post(
    "/organizations/:organizationId/projects/:projectId/applications",
    async (request, response) => {
      const organizationId = identifierSchema.parse(request.params.organizationId);
      const projectId = identifierSchema.parse(request.params.projectId);
      const input = registerApplicationRequestSchema.parse(request.body);

      const registration = await tracer.startActiveSpan("application.register", async (span) => {
        try {
          const result = await service.registerApplication(
            { organizationId, projectId },
            input,
            mutationContext(request),
          );
          span.setAttributes({
            "autrilo.organization.id": organizationId,
            "autrilo.project.id": projectId,
            "autrilo.application.id": result.application.id,
            "autrilo.application.version": result.version.version,
          });
          return result;
        } catch (error) {
          span.recordException(error instanceof Error ? error : new Error("Registration failed"));
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      });

      response.status(201).json(registration);
    },
  );

  router.get(
    "/organizations/:organizationId/projects/:projectId/applications/:applicationId/environments",
    async (request, response) => {
      const scope = {
        organizationId: identifierSchema.parse(request.params.organizationId),
        projectId: identifierSchema.parse(request.params.projectId),
        applicationId: identifierSchema.parse(request.params.applicationId),
      };
      const query = applicationListQuerySchema.parse(request.query);
      response.status(200).json(
        await service.listEnvironments(scope, {
          limit: query.limit,
          cursor: query.cursor,
        }),
      );
    },
  );

  router.get(
    "/organizations/:organizationId/projects/:projectId/applications",
    async (request, response) => {
      const organizationId = identifierSchema.parse(request.params.organizationId);
      const projectId = identifierSchema.parse(request.params.projectId);
      const query = applicationListQuerySchema.parse(request.query);
      response
        .status(200)
        .json(
          await service.listApplications(
            { organizationId, projectId },
            { limit: query.limit, cursor: query.cursor },
          ),
        );
    },
  );

  router.get(
    "/organizations/:organizationId/projects/:projectId/applications/:applicationId",
    async (request, response) => {
      response.status(200).json(
        await service.getApplication({
          organizationId: identifierSchema.parse(request.params.organizationId),
          projectId: identifierSchema.parse(request.params.projectId),
          applicationId: identifierSchema.parse(request.params.applicationId),
        }),
      );
    },
  );

  router.post(
    "/organizations/:organizationId/projects/:projectId/applications/:applicationId/environments",
    async (request, response) => {
      const scope = {
        organizationId: identifierSchema.parse(request.params.organizationId),
        projectId: identifierSchema.parse(request.params.projectId),
        applicationId: identifierSchema.parse(request.params.applicationId),
      };
      response
        .status(201)
        .json(
          await service.createEnvironment(
            scope,
            createEnvironmentRequestSchema.parse(request.body),
            mutationContext(request),
          ),
        );
    },
  );

  return router;
}

export function mutationContext(request: Request): MutationContext {
  if (request.principal) {
    return {
      actorId: request.principal.user.id,
      requestId: String(request.id),
      ipAddress: request.ip,
      userAgent: request.header("user-agent"),
    };
  }
  const actorId = request.header("x-autrilo-actor-id")?.trim();
  if (!actorId || actorId.length > 255) {
    throw new DomainError(
      "AUTHENTICATION_ERROR",
      "The x-autrilo-actor-id header must contain 1 to 255 characters for mutations",
    );
  }
  return {
    actorId,
    requestId: String(request.id),
    ipAddress: request.ip,
    userAgent: request.header("user-agent"),
  };
}
