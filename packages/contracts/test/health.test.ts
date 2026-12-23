import { describe, expect, it } from "vitest";

import { healthResponseSchema } from "../src/index.js";

describe("healthResponseSchema", () => {
  it("accepts the platform health contract", () => {
    const result = healthResponseSchema.parse({
      status: "ok",
      service: "api",
      version: "0.1.0",
      timestamp: "2026-12-23T12:00:00.000Z",
    });

    expect(result.status).toBe("ok");
  });

  it("rejects unknown services", () => {
    expect(() =>
      healthResponseSchema.parse({
        status: "ok",
        service: "browser",
        version: "0.1.0",
        timestamp: "2026-12-23T12:00:00.000Z",
      }),
    ).toThrow();
  });
});
