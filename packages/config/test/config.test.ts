import { describe, expect, it } from "vitest";

import { loadApiConfig, loadWorkerConfig } from "../src/index.js";

describe("loadApiConfig", () => {
  it("provides safe local defaults", () => {
    const config = loadApiConfig({});

    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(3000);
    expect(config.telemetryDisabled).toBe(false);
  });

  it("rejects invalid ports", () => {
    expect(() => loadApiConfig({ API_PORT: "70000" })).toThrow();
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
  });
});
