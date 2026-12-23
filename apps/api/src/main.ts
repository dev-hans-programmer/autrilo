import { loadApiConfig } from "@autrilo/config";
import { createLogger, startTelemetry } from "@autrilo/observability";

const config = loadApiConfig();
const bootstrapLogger = createLogger({
  serviceName: "autrilo-api",
  environment: config.nodeEnv,
  level: config.logLevel,
});

const telemetry = await startTelemetry({
  serviceName: "autrilo-api",
  endpoint: config.telemetryEndpoint,
  disabled: config.telemetryDisabled,
});
const { startApi } = await import("./server.js");
const api = await startApi(config);

async function shutdown(signal: NodeJS.Signals) {
  bootstrapLogger.info({ signal, event: "api.stopping" }, "Stopping API server");
  await api.close();
  await telemetry.shutdown();
  process.exitCode = 0;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
