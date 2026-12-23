import {
  createInvitationRequestSchema,
  identifierSchema,
  loginRequestSchema,
  organizationRoleSchema,
  projectRoleSchema,
  putSecretRequestSchema,
  registerRequestSchema,
  retentionPolicyRequestSchema,
} from "@autrilo/contracts";
import type { SecurityService } from "@autrilo/security";
import { Router } from "express";
import { z } from "zod";

import {
  clearSessionCookies,
  requestMetadata,
  requirePrincipal,
  setSessionCookies,
} from "../security-context.js";

export function createPublicAuthRouter(security: SecurityService, secureCookies: boolean): Router {
  const router = Router();
  router.post("/auth/register", async (request, response) => {
    const result = await security.register(
      registerRequestSchema.parse(request.body),
      requestMetadata(request),
    );
    setSessionCookies(response, result, secureCookies);
    response.status(201).json({ user: result.user, expiresAt: result.expiresAt });
  });
  router.post("/auth/login", async (request, response) => {
    const input = loginRequestSchema.parse(request.body);
    const result = await security.login(input.email, input.password, requestMetadata(request));
    setSessionCookies(response, result, secureCookies);
    response.status(200).json({ user: result.user, expiresAt: result.expiresAt });
  });
  router.post("/invitations/preview", async (request, response) => {
    const token = z.object({ token: z.string().min(32).max(500) }).parse(request.body).token;
    response.status(200).json(await security.previewInvitation(token));
  });
  return router;
}

export function createSecurityRouter(security: SecurityService, secureCookies: boolean): Router {
  const router = Router();

  router.get("/auth/session", async (request, response) => {
    const principal = requirePrincipal(request);
    response.status(200).json({
      user: principal.user,
      expiresAt: principal.sessionExpiresAt,
      organizations: await security.listOrganizations(principal.user.id),
    });
  });

  router.post("/auth/logout", async (request, response) => {
    await security.logout(requirePrincipal(request), requestMetadata(request));
    clearSessionCookies(response, secureCookies);
    response.status(204).end();
  });

  router.post("/invitations/accept", async (request, response) => {
    const organizationId = await security.acceptInvitation(
      requirePrincipal(request),
      z.object({ token: z.string().min(32).max(500) }).parse(request.body).token,
      requestMetadata(request),
    );
    response.status(200).json({ organizationId });
  });

  const invitationPath = "/organizations/:organizationId/invitations";
  router.get(invitationPath, async (request, response) => {
    response.status(200).json({
      items: await security.listInvitations(identifierSchema.parse(request.params.organizationId)),
    });
  });
  router.post(invitationPath, async (request, response) => {
    const result = await security.createInvitation(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      createInvitationRequestSchema.parse(request.body),
      requestMetadata(request),
    );
    response.status(201).json(result);
  });
  router.post(`${invitationPath}/:invitationId/rotate`, async (request, response) => {
    const { expiresInDays } = z
      .object({ expiresInDays: z.number().int().min(1).max(30).default(7) })
      .parse(request.body);
    response
      .status(200)
      .json(
        await security.rotateInvitation(
          requirePrincipal(request),
          identifierSchema.parse(request.params.organizationId),
          identifierSchema.parse(request.params.invitationId),
          expiresInDays,
          requestMetadata(request),
        ),
      );
  });
  router.delete(`${invitationPath}/:invitationId`, async (request, response) => {
    await security.revokeInvitation(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      identifierSchema.parse(request.params.invitationId),
      requestMetadata(request),
    );
    response.status(204).end();
  });

  router.get("/organizations/:organizationId/members", async (request, response) => {
    response.status(200).json({
      items: await security.listMembers(identifierSchema.parse(request.params.organizationId)),
    });
  });

  router.post("/organizations/:organizationId/members", async (request, response) => {
    const input = z.object({ email: z.email(), role: organizationRoleSchema }).parse(request.body);
    const item = await security.addOrganizationMemberByEmail(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      input.email,
      input.role,
      requestMetadata(request),
    );
    response.status(201).json(item);
  });

  router.put("/organizations/:organizationId/members/:userId", async (request, response) => {
    const input = z.object({ role: organizationRoleSchema }).parse(request.body);
    await security.setOrganizationRole(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      identifierSchema.parse(request.params.userId),
      input.role,
      requestMetadata(request),
    );
    response.status(204).end();
  });
  router.delete("/organizations/:organizationId/members/:userId", async (request, response) => {
    await security.removeOrganizationMember(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      identifierSchema.parse(request.params.userId),
      requestMetadata(request),
    );
    response.status(204).end();
  });

  router.put(
    "/organizations/:organizationId/projects/:projectId/members/:userId",
    async (request, response) => {
      const input = z.object({ role: projectRoleSchema }).parse(request.body);
      await security.setProjectRole(
        requirePrincipal(request),
        identifierSchema.parse(request.params.organizationId),
        identifierSchema.parse(request.params.projectId),
        identifierSchema.parse(request.params.userId),
        input.role,
        requestMetadata(request),
      );
      response.status(204).end();
    },
  );

  const secretPath = "/organizations/:organizationId/projects/:projectId/secrets";
  router.get(secretPath, async (request, response) => {
    response.status(200).json({
      items: await security.listSecrets(
        identifierSchema.parse(request.params.organizationId),
        identifierSchema.parse(request.params.projectId),
      ),
    });
  });
  router.post(secretPath, async (request, response) => {
    const secret = await security.putSecret(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      identifierSchema.parse(request.params.projectId),
      (() => {
        const input = putSecretRequestSchema.parse(request.body);
        return { name: input.name, value: input.value, ...(input.id ? { id: input.id } : {}) };
      })(),
      requestMetadata(request),
    );
    response.status(201).json(secret);
  });
  router.delete(`${secretPath}/:secretId`, async (request, response) => {
    await security.deleteSecret(
      requirePrincipal(request),
      identifierSchema.parse(request.params.organizationId),
      identifierSchema.parse(request.params.projectId),
      identifierSchema.parse(request.params.secretId),
      requestMetadata(request),
    );
    response.status(204).end();
  });

  router.get("/organizations/:organizationId/audit-events", async (request, response) => {
    const organizationId = identifierSchema.parse(request.params.organizationId);
    const projectId = request.query.projectId
      ? identifierSchema.parse(request.query.projectId)
      : undefined;
    const limit = z.coerce.number().int().min(1).max(500).default(100).parse(request.query.limit);
    response.status(200).json({
      items: await security.listAuditEvents(organizationId, projectId, limit),
    });
  });

  const retentionPath = "/organizations/:organizationId/projects/:projectId/retention";
  router.get(retentionPath, async (request, response) => {
    const organizationId = identifierSchema.parse(request.params.organizationId);
    const projectId = identifierSchema.parse(request.params.projectId);
    response.status(200).json(
      (await security.getRetentionPolicy(organizationId, projectId)) ?? {
        organizationId,
        projectId,
        runDays: 90,
        artifactDays: 30,
        auditDays: 365,
        updatedBy: requirePrincipal(request).user.id,
        updatedAt: new Date(0).toISOString(),
      },
    );
  });
  router.put(retentionPath, async (request, response) => {
    const input = retentionPolicyRequestSchema.parse(request.body);
    response.status(200).json(
      await security.putRetentionPolicy(
        requirePrincipal(request),
        {
          organizationId: identifierSchema.parse(request.params.organizationId),
          projectId: identifierSchema.parse(request.params.projectId),
          ...input,
        },
        requestMetadata(request),
      ),
    );
  });

  return router;
}
