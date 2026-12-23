import type { WorkerConfig } from "@flits/config";
import { createLogger, getMeter } from "@flits/observability";

import { startHealthServer } from "./health-server.js";

export function startWorker(config: WorkerConfig) {
  const logger = createLogger({
    serviceName: "flits-worker",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const meter = getMeter("@flits/worker");
  const heartbeatCounter = meter.createCounter("flits.worker.heartbeat", {
    description: "Worker heartbeat count",
  });
  const healthServer = startHealthServer({
    host: config.healthHost,
    port: config.healthPort,
  });

  logger.info(
    {
      event: "worker.started",
      healthHost: config.healthHost,
      healthPort: config.healthPort,
    },
    "Worker started",
  );

  const heartbeat = setInterval(() => {
    heartbeatCounter.add(1);
    logger.debug({ event: "worker.heartbeat" }, "Worker heartbeat");
  }, config.heartbeatIntervalMs);
  heartbeat.unref();

  return {
    async close() {
      clearInterval(heartbeat);
      await healthServer.close();
      logger.info({ event: "worker.stopped" }, "Worker stopped");
    },
  };
}
