import { createServer } from "node:http";

import type { HealthResponse } from "@flits/contracts";

export function startHealthServer(options: { host: string; port: number }) {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/health/live") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: "RESOURCE_NOT_FOUND" } }));
      return;
    }

    const payload: HealthResponse = {
      status: "ok",
      service: "worker",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      checks: {
        queue: "not_configured",
        browser: "not_configured",
      },
    };

    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(payload));
  });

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
