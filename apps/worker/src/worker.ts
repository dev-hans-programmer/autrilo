import { hostname } from "node:os";

import type { WorkerConfig } from "@flits/config";
import { createLogger, getMeter, getTracer, SpanStatusCode } from "@flits/observability";
import { PostgresControlPlaneRepository } from "@flits/persistence";
import { startRunQueueWorker } from "@flits/queue";

import { startHealthServer } from "./health-server.js";

export function startWorker(config: WorkerConfig) {
  const logger = createLogger({
    serviceName: "flits-worker",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const meter = getMeter("@flits/worker");
  const tracer = getTracer("@flits/worker/runs");
  const workerId = `${hostname()}:${process.pid}`;
  const repository = new PostgresControlPlaneRepository({
    connectionString: config.databaseUrl,
    maxConnections: config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
  });
  const runWorker = startRunQueueWorker({
    redisUrl: config.redisUrl,
    concurrency: config.runConcurrency,
    async processor(data, job) {
      await tracer.startActiveSpan("run.accept", async (span) => {
        try {
          span.setAttributes({
            "flits.run.id": data.runId,
            "flits.organization.id": data.organizationId,
            "flits.project.id": data.projectId,
            "messaging.message.id": String(job.id),
            "flits.worker.id": workerId,
          });
          const run = await repository.markRunAccepted({
            runId: data.runId,
            workerId,
            acceptedAt: new Date().toISOString(),
          });
          if (!run) throw new Error(`Run ${data.runId} was not found`);
          logger.info(
            { event: "run.accepted", runId: data.runId, jobId: job.id, workerId },
            "Run accepted by worker",
          );
        } catch (error) {
          span.recordException(error instanceof Error ? error : new Error("Run accept failed"));
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      });
    },
  });
  runWorker.on("failed", (job, error) => {
    logger.error(
      { event: "run.job.failed", runId: job?.data.runId, jobId: job?.id, error },
      "Run dispatch job failed",
    );
  });
  runWorker.on("error", (error) => {
    logger.error({ event: "run.worker.error", error }, "Run queue worker error");
  });
  const heartbeatCounter = meter.createCounter("flits.worker.heartbeat", {
    description: "Worker heartbeat count",
  });
  const healthServer = startHealthServer({
    host: config.healthHost,
    port: config.healthPort,
    async readiness() {
      const [databaseReady, queueReady] = await Promise.all([
        repository.isReady(),
        Promise.race([
          runWorker.waitUntilReady().then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
        ]).catch(() => false),
      ]);
      return {
        database: databaseReady ? "ok" : "unavailable",
        queue: queueReady ? "ok" : "unavailable",
        browser: "not_configured",
      };
    },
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
      await runWorker.close();
      await repository.close();
      await healthServer.close();
      logger.info({ event: "worker.stopped" }, "Worker stopped");
    },
  };
}
