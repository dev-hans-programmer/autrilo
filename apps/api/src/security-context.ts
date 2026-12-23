import type { Request, RequestHandler, Response } from "express";
import type { Permission, Principal, SecurityService } from "@autrilo/security";
import { SecurityError } from "@autrilo/security";

declare global {
  // Express uses namespace merging for request extensions.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

const sessionCookie = "autrilo_session";
const csrfCookie = "autrilo_csrf";

export function cookieValue(request: Request, name: string): string | undefined {
  const cookie = request.header("cookie");
  if (!cookie) return undefined;
  for (const item of cookie.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) {
      return decodeURIComponent(item.slice(separator + 1).trim());
    }
  }
  return undefined;
}

export function setSessionCookies(
  response: Response,
  credential: { token: string; csrfToken: string; expiresAt: string },
  secure: boolean,
) {
  const base = `Path=/; SameSite=Strict; Expires=${new Date(credential.expiresAt).toUTCString()}${secure ? "; Secure" : ""}`;
  response.append(
    "Set-Cookie",
    `${sessionCookie}=${encodeURIComponent(credential.token)}; HttpOnly; ${base}`,
  );
  response.append(
    "Set-Cookie",
    `${csrfCookie}=${encodeURIComponent(credential.csrfToken)}; ${base}`,
  );
}

export function clearSessionCookies(response: Response, secure: boolean) {
  const base = `Path=/; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
  response.append("Set-Cookie", `${sessionCookie}=; HttpOnly; ${base}`);
  response.append("Set-Cookie", `${csrfCookie}=; ${base}`);
}

export function authenticateRequests(security: SecurityService): RequestHandler {
  return async (request, _response, next) => {
    try {
      request.principal = await security.authenticate(cookieValue(request, sessionCookie));
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireCsrf(security: SecurityService): RequestHandler {
  return async (request, _response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
    try {
      const principal = requirePrincipal(request);
      const token = request.header("x-csrf-token")?.trim();
      if (!token || token !== cookieValue(request, csrfCookie)) {
        throw new SecurityError("ACCESS_DENIED", "CSRF token is invalid");
      }
      await security.validateCsrf(principal.sessionId, token);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function authorizeTenantRequests(security: SecurityService): RequestHandler {
  return async (request, _response, next) => {
    try {
      const match = /^\/organizations\/([^/]+)(?:\/projects\/([^/]+))?/.exec(request.path);
      if (!match) return next();
      const organizationId = match[1]!;
      const projectId = match[2];
      const principal = requirePrincipal(request);
      if (!projectId) {
        if (
          request.path === `/organizations/${organizationId}/projects` &&
          request.method === "POST"
        ) {
          await security.authorize(principal, organizationId, undefined, "organization:manage");
        } else if (/\/(?:members|invitations)(?:\/|$)/.test(request.path)) {
          await security.authorize(
            principal,
            organizationId,
            undefined,
            request.method === "GET" ? "organization:audit" : "organization:manage",
          );
        } else if (/\/audit-events$/.test(request.path)) {
          await security.authorize(principal, organizationId, undefined, "organization:audit");
        } else {
          await security.ensureOrganizationMember(principal, organizationId);
        }
        return next();
      }
      await security.authorize(principal, organizationId, projectId, permissionFor(request));
      next();
    } catch (error) {
      next(error);
    }
  };
}

function permissionFor(request: Request): Permission {
  if (/\/members(?:\/|$)/.test(request.path)) return "project:manage";
  if (/\/secrets(?:\/|$)/.test(request.path)) return "secret:manage";
  if (/\/retention$/.test(request.path)) {
    return request.method === "GET" ? "project:view" : "retention:manage";
  }
  if (/\/audit-events$/.test(request.path)) return "organization:audit";
  if (/\/artifacts\//.test(request.path)) return "artifact:read";
  if (request.method === "POST" && /\/runs$/.test(request.path)) return "run:execute";
  if (["GET", "HEAD"].includes(request.method)) return "project:view";
  return "automation:edit";
}

export function requirePrincipal(request: Request): Principal {
  if (!request.principal) {
    throw new SecurityError("AUTHENTICATION_REQUIRED", "Authentication is required");
  }
  return request.principal;
}

export function requestMetadata(request: Request) {
  return {
    requestId: String(request.id),
    ipAddress: request.ip,
    userAgent: request.header("user-agent"),
  };
}
