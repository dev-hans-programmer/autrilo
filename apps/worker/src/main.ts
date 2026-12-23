import { loadWorkerConfig } from "@autrilo/config";
import { createLogger, startTelemetry } from "@autrilo/observability";

const config = loadWorkerConfig();
const bootstrapLogger = createLogger({
  serviceName: "autrilo-worker",
  environment: config.nodeEnv,
  level: config.logLevel,
});
const telemetry = await startTelemetry({
  serviceName: "autrilo-worker",
  endpoint: config.telemetryEndpoint,
  disabled: config.telemetryDisabled,
});
const { startWorker } = await import("./worker.js");
const worker = startWorker(config);

async function shutdown(signal: NodeJS.Signals) {
  bootstrapLogger.info({ signal, event: "worker.stopping" }, "Stopping worker");
  await worker.close();
  await telemetry.shutdown();
  process.exitCode = 0;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
