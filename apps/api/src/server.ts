import type { ApiConfig } from "@flits/config";
import {
  ControlPlaneService,
  DatasetService,
  RunOutboxDispatcher,
  RunService,
} from "@flits/domain";
import { createLogger } from "@flits/observability";
import { PostgresControlPlaneRepository } from "@flits/persistence";
import { BullRunQueue } from "@flits/queue";
import { PlaywrightRecorderBrowserFactory, RecorderSessionService } from "@flits/recorder";

import { createApp } from "./app.js";
import { FileArtifactContentReader, ObjectArtifactContentReader } from "./artifact-reader.js";
import { attachRecorderWebSocketServer } from "./recorder-websocket.js";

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
  const runQueue = new BullRunQueue(config.redisUrl);
  const runs = new RunService(repository, repository, repository);
  const runOutbox = new RunOutboxDispatcher(repository, runQueue);
  const artifactReader =
    config.artifactStore === "filesystem"
      ? new FileArtifactContentReader(config.artifactRoot)
      : new ObjectArtifactContentReader({
          endpoint: config.objectStorageEndpoint,
          accessKey: config.objectStorageAccessKey,
          secretKey: config.objectStorageSecretKey,
          bucket: config.objectStorageBucket,
        });
  const recorder = new RecorderSessionService(
    {
      defaultTimeoutMs: config.recorderBrowserTimeoutMs,
      sessionTtlMs: config.recorderSessionTtlMs,
      maxSessions: config.recorderMaxSessions,
    },
    new PlaywrightRecorderBrowserFactory(config.recorderBrowserHeadless),
  );
  const app = createApp({
    environment: config.nodeEnv,
    logLevel: config.logLevel,
    controlPlane,
    datasets,
    runs,
    runOutbox,
    artifactReader,
    recorder,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info(
      { host: config.host, port: config.port, event: "api.started" },
      "API server started",
    );
  });
  const recorderSockets = attachRecorderWebSocketServer(server, recorder, logger);

  const dispatchPending = async () => {
    try {
      const result = await runOutbox.dispatchPending(config.runDispatchBatchSize);
      if (result.dispatched > 0 || result.failed > 0) {
        logger.info({ event: "run.outbox.dispatched", ...result }, "Run outbox dispatch completed");
      }
    } catch (error) {
      logger.error({ error, event: "run.outbox.failed" }, "Run outbox dispatch failed");
    }
  };
  void dispatchPending();
  const dispatchTimer = setInterval(() => void dispatchPending(), config.runDispatchIntervalMs);
  dispatchTimer.unref();

  return {
    async close() {
      clearInterval(dispatchTimer);
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      await runOutbox.close();
      for (const socket of recorderSockets.clients) socket.terminate();
      await new Promise<void>((resolve) => recorderSockets.close(() => resolve()));
      await recorder.close();
      await controlPlane.close();
    },
  };
}
