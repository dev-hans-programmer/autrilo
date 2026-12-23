import type { ApiConfig } from "@flits/config";
import { createLogger } from "@flits/observability";

import { createApp } from "./app.js";

export async function startApi(config: ApiConfig) {
  const logger = createLogger({
    serviceName: "flits-api",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const app = createApp({
    environment: config.nodeEnv,
    logLevel: config.logLevel,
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
    },
  };
}
