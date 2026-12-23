import { randomUUID } from "node:crypto";

import type { ApiError, HealthResponse } from "@flits/contracts";
import { createLogger, getTracer, SpanStatusCode, type LogLevel } from "@flits/observability";
import cors from "cors";
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";

const version = "0.1.0";
const tracer = getTracer("@flits/api");

export interface AppOptions {
  environment?: string;
  logLevel?: LogLevel;
}

export function createApp(options: AppOptions = {}): Express {
  const logger = createLogger({
    serviceName: "flits-api",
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

  app.get("/api/v1/health/ready", (request, response) => {
    const payload: HealthResponse = {
      status: "ok",
      service: "api",
      version,
      timestamp: new Date().toISOString(),
      requestId: String(request.id),
      checks: {
        database: "not_configured",
        queue: "not_configured",
      },
    };

    response.status(200).json(payload);
  });

  app.get("/api/v1/system/info", (_request, response) => {
    response.status(200).json({
      name: "Flits Automation Product",
      version,
      phase: 1,
    });
  });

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
    const payload: ApiError = {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
        requestId: String(request.id),
      },
    };
    response.status(500).json(payload);
  };
  app.use(errorHandler);

  return app;
}

const traceRequest: RequestHandler = (request, response, next) => {
  tracer.startActiveSpan(`${request.method} ${request.path}`, (span) => {
    span.setAttributes({
      "http.request.method": request.method,
      "url.path": request.path,
      "flits.request.id": String(request.id),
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
