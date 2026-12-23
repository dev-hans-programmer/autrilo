import { randomUUID } from "node:crypto";

import { openApiDocument, type ApiError, type HealthResponse } from "@autrilo/contracts";
import {
  DomainError,
  type ControlPlaneService,
  type DatasetService,
  type RunOutboxDispatcher,
  type RunService,
} from "@autrilo/domain";
import type { RecorderSessionManager } from "@autrilo/recorder";
import { SecurityError, type SecurityService } from "@autrilo/security";
import { createLogger, getTracer, SpanStatusCode, type LogLevel } from "@autrilo/observability";
import cors from "cors";
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { ZodError } from "zod";

import { createControlPlaneRouter } from "./routes/control-plane.js";
import { createDatasetRouter } from "./routes/datasets.js";
import { createRunRouter } from "./routes/runs.js";
import { createRecorderRouter } from "./routes/recorder.js";
import { createWorkflowRouter } from "./routes/workflows.js";
import { createPublicAuthRouter, createSecurityRouter } from "./routes/security.js";
import { authenticateRequests, authorizeTenantRequests, requireCsrf } from "./security-context.js";
import type { DistributedRateLimiter } from "./rate-limit.js";
import type { ArtifactContentReader } from "./artifact-reader.js";

const version = "0.15.0";
const tracer = getTracer("@autrilo/api");

export interface AppOptions {
  environment?: string;
  logLevel?: LogLevel;
  controlPlane?: ControlPlaneService;
  datasets?: DatasetService;
  runs?: RunService;
  runOutbox?: RunOutboxDispatcher;
  artifactReader?: ArtifactContentReader;
  recorder?: RecorderSessionManager;
  security?: SecurityService;
  rateLimiter?: DistributedRateLimiter;
  apiRateLimitPerMinute?: number;
  authRateLimitPer15Minutes?: number;
  secureCookies?: boolean;
}

export function createApp(options: AppOptions = {}): Express {
  const logger = createLogger({
    serviceName: "autrilo-api",
    environment: options.environment,
    level: options.logLevel,
  });
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: false }));
  app.use(
    pinoHttp({
      logger,
      genReqId(request, response) {
        const incomingId = request.headers["x-request-id"];
        const requestId = typeof incomingId === "string" ? incomingId : randomUUID();
        response.setHeader("x-request-id", requestId);
        return requestId;
      },
      customProps(request) {
        return { request_id: request.id };
      },
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(traceRequest);

  app.get("/health/live", (request, response) => {
    const payload: HealthResponse = {
      status: "ok",
      service: "api",
      version,
      timestamp: new Date().toISOString(),
      requestId: String(request.id),
    };

    response.status(200).json(payload);
  });

  app.get("/api/v1/health/ready", async (request, response) => {
    const [databaseReady, queueReady] = await Promise.all([
      options.controlPlane?.isReady(),
      options.runOutbox?.isReady(),
    ]);
    const database = options.controlPlane
      ? databaseReady
        ? "ok"
        : "unavailable"
      : "not_configured";
    const queue = options.runOutbox ? (queueReady ? "ok" : "unavailable") : "not_configured";
    const status = database === "unavailable" || queue === "unavailable" ? "degraded" : "ok";
    const payload: HealthResponse = {
      status,
      service: "api",
      version,
      timestamp: new Date().toISOString(),
      requestId: String(request.id),
      checks: {
        database,
        queue,
      },
    };

    response.status(status === "ok" ? 200 : 503).json(payload);
  });

  app.get("/api/v1/openapi.json", (_request, response) => {
    response.status(200).json(openApiDocument);
  });

  app.get("/api/v1/system/info", (_request, response) => {
    response.status(200).json({
      name: "Autrilo Automation Product",
      version,
      phase: 14,
    });
  });

  if (options.rateLimiter) {
    app.use(
      "/api/v1",
      options.rateLimiter.middleware({
        prefix: "ip",
        limit: options.apiRateLimitPerMinute ?? 3_000,
        windowSeconds: 60,
        key: (request) => request.ip ?? "unknown",
        message: "API request rate exceeded. Please retry shortly.",
      }),
    );
  }

  if (options.security) {
    if (options.rateLimiter) {
      app.post(
        ["/api/v1/auth/login", "/api/v1/auth/register"],
        options.rateLimiter.middleware({
          prefix: "authentication",
          limit: options.authRateLimitPer15Minutes ?? 50,
          windowSeconds: 15 * 60,
          key: (request) => request.ip ?? "unknown",
          failClosed: true,
          message: "Too many sign-in or registration attempts. Please retry later.",
        }),
      );
    }
    app.use("/api/v1", createPublicAuthRouter(options.security, options.secureCookies ?? false));
    app.use("/api/v1", authenticateRequests(options.security));
    if (options.rateLimiter) {
      app.use(
        "/api/v1",
        options.rateLimiter.middleware({
          prefix: "organization",
          limit: async (request) => {
            const organizationId = /^\/organizations\/([^/]+)/.exec(request.path)?.[1];
            return organizationId
              ? ((await options.security!.getOrganizationQuota(organizationId))
                  ?.requestsPerMinute ?? 1_200)
              : (options.apiRateLimitPerMinute ?? 3_000);
          },
          windowSeconds: 60,
          key: (request) =>
            /^\/organizations\/([^/]+)/.exec(request.path)?.[1] ?? request.principal!.user.id,
        }),
      );
      app.use("/api/v1", (request, response, next) => {
        if (request.method !== "POST" || !/\/runs$/.test(request.path)) return next();
        return options.rateLimiter!.middleware({
          prefix: "runs-daily",
          limit: async (innerRequest) => {
            const organizationId = /^\/organizations\/([^/]+)/.exec(innerRequest.path)?.[1];
            return organizationId
              ? ((await options.security!.getOrganizationQuota(organizationId))?.runsPerDay ?? 100)
              : 0;
          },
          windowSeconds: 86_400,
          key: (innerRequest) =>
            /^\/organizations\/([^/]+)/.exec(innerRequest.path)?.[1] ?? "unknown",
          failClosed: true,
        })(request, response, next);
      });
    }
    app.use("/api/v1", requireCsrf(options.security));
    app.use("/api/v1", authorizeTenantRequests(options.security));
    app.use("/api/v1", createSecurityRouter(options.security, options.secureCookies ?? false));
  }

  if (options.controlPlane) {
    app.use("/api/v1", createControlPlaneRouter(options.controlPlane, options.security));
    app.use("/api/v1", createWorkflowRouter(options.controlPlane));
  }
  if (options.datasets) {
    app.use("/api/v1", createDatasetRouter(options.datasets));
  }
  if (options.runs && options.runOutbox) {
    app.use(
      "/api/v1",
      createRunRouter(options.runs, options.runOutbox, options.artifactReader, options.security),
    );
  }
  if (options.controlPlane && options.recorder) {
    app.use("/api/v1", createRecorderRouter(options.controlPlane, options.recorder));
  }

  app.use((_request, response) => {
    const payload: ApiError = {
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "Resource not found",
      },
    };
    response.status(404).json(payload);
  });

  const errorHandler: ErrorRequestHandler = (error, request, response, _next) => {
    request.log.error({ error }, "request_failed");
    const mapped = mapError(error, String(request.id));
    response.status(mapped.status).json(mapped.payload);
  };
  app.use(errorHandler);

  return app;
}

function mapError(error: unknown, requestId: string): { status: number; payload: ApiError } {
  if (error instanceof SecurityError) {
    const statusByCode = {
      AUTHENTICATION_REQUIRED: 401,
      INVALID_CREDENTIALS: 401,
      ACCESS_DENIED: 403,
      CONFLICT: 409,
      NOT_FOUND: 404,
    } as const;
    const apiCode =
      error.code === "AUTHENTICATION_REQUIRED" || error.code === "INVALID_CREDENTIALS"
        ? "AUTHENTICATION_ERROR"
        : error.code === "ACCESS_DENIED"
          ? "AUTHORIZATION_ERROR"
          : error.code === "NOT_FOUND"
            ? "RESOURCE_NOT_FOUND"
            : "CONFLICT";
    return {
      status: statusByCode[error.code],
      payload: { error: { code: apiCode, message: error.message, requestId } },
    };
  }
  if (error instanceof DomainError) {
    const statusByCode = {
      AUTHENTICATION_ERROR: 401,
      VALIDATION_ERROR: 400,
      RESOURCE_NOT_FOUND: 404,
      CONFLICT: 409,
    } as const;
    const payload: ApiError = {
      error: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.details ? { details: error.details } : {}),
      },
    };
    return { status: statusByCode[error.code], payload };
  }

  if (error instanceof ZodError) {
    return validationError(requestId, "Request validation failed", {
      issues: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  if (isMalformedJsonError(error)) {
    return validationError(requestId, "Request body contains malformed JSON");
  }

  return {
    status: 500,
    payload: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
        requestId,
      },
    },
  };
}

function validationError(
  requestId: string,
  message: string,
  details?: Record<string, unknown>,
): { status: number; payload: ApiError } {
  return {
    status: 400,
    payload: {
      error: {
        code: "VALIDATION_ERROR",
        message,
        requestId,
        ...(details ? { details } : {}),
      },
    },
  };
}

function isMalformedJsonError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.parse.failed"
  );
}

const traceRequest: RequestHandler = (request, response, next) => {
  tracer.startActiveSpan(`${request.method} ${request.path}`, (span) => {
    span.setAttributes({
      "http.request.method": request.method,
      "url.path": request.path,
      "autrilo.request.id": String(request.id),
    });
    response.on("finish", () => {
      span.setAttribute("http.response.status_code", response.statusCode);
      if (response.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.end();
    });
    next();
  });
};
