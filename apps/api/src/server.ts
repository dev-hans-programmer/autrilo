import type { ApiConfig } from "@autrilo/config";
import {
  ControlPlaneService,
  DatasetService,
  RunOutboxDispatcher,
  RunService,
} from "@autrilo/domain";
import { createLogger, getMeter } from "@autrilo/observability";
import { PostgresControlPlaneRepository } from "@autrilo/persistence";
import { BullRunQueue } from "@autrilo/queue";
import { PlaywrightRecorderBrowserFactory, RecorderSessionService } from "@autrilo/recorder";
import { ArtifactUrlSigner, SecurityService } from "@autrilo/security";

import { createApp } from "./app.js";
import { FileArtifactContentReader, ObjectArtifactContentReader } from "./artifact-reader.js";
import { attachRecorderWebSocketServer } from "./recorder-websocket.js";
import { DistributedRateLimiter } from "./rate-limit.js";
import { enforceRetention } from "./retention.js";

export async function startApi(config: ApiConfig) {
  const logger = createLogger({
    serviceName: "autrilo-api",
    environment: config.nodeEnv,
    level: config.logLevel,
  });
  const recorderMeter = getMeter("@autrilo/api/recorder");
  const recorderEventCounter = recorderMeter.createCounter("autrilo.recorder.events", {
    description: "Recorder events emitted by type and session state",
  });
  const recorderCaptureLag = recorderMeter.createHistogram("autrilo.recorder.capture.lag", {
    description: "Delay between browser interaction and normalized recorder event",
    unit: "ms",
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
  const security = new SecurityService(
    repository,
    config.secretVaultMasterKey,
    new ArtifactUrlSigner(config.artifactSigningKey),
    config.sessionTtlMs,
  );
  const rateLimiter = new DistributedRateLimiter(config.redisUrl);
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
      authStateEncryptionKey: config.authStateEncryptionKey,
      observe(observation) {
        const attributes = {
          "recorder.event.type": observation.eventType,
          "recorder.session.status": observation.status,
          ...(observation.actionType ? { "recorder.action.type": observation.actionType } : {}),
          ...(observation.locatorConfidence
            ? { "recorder.locator.confidence": observation.locatorConfidence }
            : {}),
        };
        recorderEventCounter.add(1, attributes);
        if (observation.captureLagMs !== undefined) {
          recorderCaptureLag.record(observation.captureLagMs, attributes);
        }
        logger.debug(
          {
            event: "recorder.event.emitted",
            session_id: observation.sessionId,
            organization_id: observation.organizationId,
            project_id: observation.projectId,
            application_id: observation.applicationId,
            recorder_event_type: observation.eventType,
            action_type: observation.actionType,
            locator_confidence: observation.locatorConfidence,
            locator_source: observation.locatorSource,
            page_id: observation.pageId,
            is_main_frame: observation.isMainFrame,
            capture_lag_ms: observation.captureLagMs,
          },
          "Recorder event emitted",
        );
      },
      onPersistenceError(error, sessionId) {
        logger.error(
          { error, event: "recorder.persistence.failed", session_id: sessionId },
          "Recorder state persistence failed",
        );
      },
    },
    new PlaywrightRecorderBrowserFactory(config.recorderBrowserHeadless),
    repository,
  );
  await recorder.initialize();
  const app = createApp({
    environment: config.nodeEnv,
    logLevel: config.logLevel,
    controlPlane,
    datasets,
    runs,
    runOutbox,
    artifactReader,
    recorder,
    security,
    rateLimiter,
    apiRateLimitPerMinute: config.apiRateLimitPerMinute,
    authRateLimitPer15Minutes: config.authRateLimitPer15Minutes,
    secureCookies: config.secureCookies,
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info(
      { host: config.host, port: config.port, event: "api.started" },
      "API server started",
    );
  });
  const recorderSockets = attachRecorderWebSocketServer(server, recorder, logger, security);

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
  const enforceDataRetention = async () => {
    try {
      const result = await enforceRetention(repository, artifactReader);
      if (result.artifactsDeleted || result.runsDeleted || result.auditEventsDeleted) {
        logger.info({ event: "retention.enforced", ...result }, "Data retention enforced");
      }
    } catch (error) {
      logger.error({ error, event: "retention.failed" }, "Data retention enforcement failed");
    }
  };
  void enforceDataRetention();
  const retentionTimer = setInterval(() => void enforceDataRetention(), 60 * 60_000);
  retentionTimer.unref();

  return {
    async close() {
      clearInterval(dispatchTimer);
      clearInterval(retentionTimer);
      // Upgraded WebSocket connections are not closed by server.close(). End
      // them first so graceful shutdown and development hot reload cannot hang.
      for (const socket of recorderSockets.clients) socket.terminate();
      await new Promise<void>((resolve) => recorderSockets.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      await runOutbox.close();
      await rateLimiter.close();
      await recorder.close();
      await controlPlane.close();
    },
  };
}
