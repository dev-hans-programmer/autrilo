import { hostname } from "node:os";

import type { WorkerConfig } from "@autrilo/config";
import { createLogger, getMeter, getTracer, SpanStatusCode } from "@autrilo/observability";
import { PostgresControlPlaneRepository } from "@autrilo/persistence";
import { startRunQueueWorker } from "@autrilo/queue";
import { ArtifactUrlSigner, SecurityService } from "@autrilo/security";

import { FileArtifactStore, ObjectArtifactStore } from "./artifact-store.js";
import { startHealthServer } from "./health-server.js";
import { PlaywrightSessionFactory } from "./playwright-session.js";
import { EnvironmentSecretProvider, RunExecutor } from "./run-executor.js";

export function startWorker(config: WorkerConfig) {
  const logger = createLogger({
    serviceName: "autrilo-worker",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const meter = getMeter("@autrilo/worker");
  const tracer = getTracer("@autrilo/worker/runs");
  const workerId = `${hostname()}:${process.pid}`;
  const repository = new PostgresControlPlaneRepository({
    connectionString: config.databaseUrl,
    maxConnections: config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
  });
  const browsers = new PlaywrightSessionFactory({
    headless: config.browserHeadless,
    defaultTimeoutMs: config.browserTimeoutMs,
    authStateEncryptionKey: config.authStateEncryptionKey,
  });
  const security = new SecurityService(
    repository,
    config.secretVaultMasterKey,
    new ArtifactUrlSigner("worker-unused-artifact-signing-key"),
  );
  const artifactStore =
    config.artifactStore === "filesystem"
      ? new FileArtifactStore(config.artifactRoot)
      : new ObjectArtifactStore({
          endpoint: config.objectStorageEndpoint,
          accessKey: config.objectStorageAccessKey,
          secretKey: config.objectStorageSecretKey,
          bucket: config.objectStorageBucket,
        });
  const executor = new RunExecutor(
    repository,
    browsers,
    artifactStore,
    new EnvironmentSecretProvider(process.env, security),
    workerId,
    config.screenshotMode,
  );
  void artifactStore.initialize().catch((error) => {
    logger.warn(
      { event: "artifact.store.initialization.failed", error },
      "Artifact store unavailable",
    );
  });
  const runWorker = startRunQueueWorker({
    redisUrl: config.redisUrl,
    concurrency: config.runConcurrency,
    async processor(data, job) {
      await tracer.startActiveSpan("run.accept", async (span) => {
        try {
          span.setAttributes({
            "autrilo.run.id": data.runId,
            "autrilo.organization.id": data.organizationId,
            "autrilo.project.id": data.projectId,
            "messaging.message.id": String(job.id),
            "autrilo.worker.id": workerId,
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
          let status: "succeeded" | "failed" | "ignored";
          try {
            status = await executor.execute(data);
          } catch (error) {
            await repository
              .completeRun({
                runId: data.runId,
                status: "failed",
                finishedAt: new Date().toISOString(),
              })
              .catch(() => null);
            throw error;
          }
          logger.info(
            { event: "run.execution.completed", runId: data.runId, jobId: job.id, status },
            "Run execution completed",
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
  const heartbeatCounter = meter.createCounter("autrilo.worker.heartbeat", {
    description: "Worker heartbeat count",
  });
  const healthServer = startHealthServer({
    host: config.healthHost,
    port: config.healthPort,
    async readiness() {
      const [databaseReady, queueReady, browserReady, artifactStoreReady] = await Promise.all([
        repository.isReady(),
        Promise.race([
          runWorker.waitUntilReady().then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
        ]).catch(() => false),
        browsers.isReady(),
        artifactStore.isReady(),
      ]);
      return {
        database: databaseReady ? "ok" : "unavailable",
        queue: queueReady ? "ok" : "unavailable",
        browser: browserReady ? "ok" : "unavailable",
        artifactStore: artifactStoreReady ? "ok" : "unavailable",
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
      await browsers.close();
      await repository.close();
      await healthServer.close();
      logger.info({ event: "worker.stopped" }, "Worker stopped");
    },
  };
}
