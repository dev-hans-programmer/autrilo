import { createServer, type ServerResponse } from "node:http";

import type { HealthResponse } from "@autrilo/contracts";

type DependencyStatus = "ok" | "not_configured" | "unavailable";

export function startHealthServer(options: {
  host: string;
  port: number;
  readiness?: () => Promise<Record<string, DependencyStatus>>;
}) {
  const server = createServer(async (request, response) => {
    if (request.method !== "GET") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: "RESOURCE_NOT_FOUND" } }));
      return;
    }

    if (request.url === "/health/ready") {
      const checks = options.readiness
        ? await options.readiness()
        : { queue: "not_configured" as const, database: "not_configured" as const };
      const status = Object.values(checks).includes("unavailable") ? "degraded" : "ok";
      respond(response, status === "ok" ? 200 : 503, { status, checks });
      return;
    }

    if (request.url !== "/health/live") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: "RESOURCE_NOT_FOUND" } }));
      return;
    }

    respond(response, 200, {
      status: "ok",
      checks: { queue: "not_configured", browser: "not_configured" },
    });
  });

  function respond(
    response: ServerResponse,
    statusCode: number,
    state: Pick<HealthResponse, "status" | "checks">,
  ) {
    const payload: HealthResponse = {
      status: state.status,
      service: "worker",
      version: "0.7.0",
      timestamp: new Date().toISOString(),
      checks: state.checks,
    };

    response.writeHead(statusCode, { "content-type": "application/json" });
    response.end(JSON.stringify(payload));
  }

  server.listen(options.port, options.host);

  return {
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  };
}
