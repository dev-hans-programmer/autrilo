import { describe, expect, it } from "vitest";

import { loadApiConfig, loadWorkerConfig } from "../src/index.js";

describe("loadApiConfig", () => {
  it("provides safe local defaults", () => {
    const config = loadApiConfig({});

    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(3000);
    expect(config.telemetryDisabled).toBe(false);
    expect(config.artifactStore).toBe("object");
    expect(config.recorderBrowserHeadless).toBe(true);
    expect(config.apiRateLimitPerMinute).toBe(3_000);
    expect(config.authRateLimitPer15Minutes).toBe(50);
  });

  it("rejects invalid ports", () => {
    expect(() => loadApiConfig({ API_PORT: "70000" })).toThrow();
  });

  it("refuses development cryptographic keys in production", () => {
    expect(() => loadApiConfig({ NODE_ENV: "production" })).toThrow("AUTH_STATE_ENCRYPTION_KEY");
  });

  it("parses worker overrides and telemetry flags", () => {
    const config = loadWorkerConfig({
      WORKER_HEALTH_PORT: "4101",
      WORKER_HEARTBEAT_INTERVAL_MS: "2500",
      OTEL_SDK_DISABLED: "true",
    });

    expect(config.healthPort).toBe(4101);
    expect(config.heartbeatIntervalMs).toBe(2500);
    expect(config.telemetryDisabled).toBe(true);
    expect(config.browserHeadless).toBe(true);
    expect(config.browserTimeoutMs).toBe(30_000);
    expect(config.artifactRoot).toBe("./data/artifacts");
    expect(config.artifactStore).toBe("object");
    expect(config.objectStorageBucket).toBe("autrilo-artifacts");
    expect(config.screenshotMode).toBe("every-step");
  });
});
