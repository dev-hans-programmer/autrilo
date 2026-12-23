import { loadApiConfig } from "@flits/config";
import { createLogger, startTelemetry } from "@flits/observability";

const config = loadApiConfig();
const bootstrapLogger = createLogger({
  serviceName: "flits-api",
  environment: config.nodeEnv,
  level: config.logLevel,
});

const telemetry = await startTelemetry({
  serviceName: "flits-api",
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
