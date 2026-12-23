import type { ApiConfig } from "@flits/config";
import { ControlPlaneService, DatasetService } from "@flits/domain";
import { createLogger } from "@flits/observability";
import { PostgresControlPlaneRepository } from "@flits/persistence";

import { createApp } from "./app.js";

export async function startApi(config: ApiConfig) {
  const logger = createLogger({
    serviceName: "flits-api",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const repository = new PostgresControlPlaneRepository({
    connectionString: config.databaseUrl,
    maxConnections: config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
  });
  const controlPlane = new ControlPlaneService(repository);
  const datasets = new DatasetService(repository);
  const app = createApp({
    environment: config.nodeEnv,
    logLevel: config.logLevel,
    controlPlane,
    datasets,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info(
      { host: config.host, port: config.port, event: "api.started" },
      "API server started",
    );
  });

  return {
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      await controlPlane.close();
    },
  };
}
