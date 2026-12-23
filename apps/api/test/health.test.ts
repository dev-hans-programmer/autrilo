import { healthResponseSchema } from "@autrilo/contracts";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

describe("API health routes", () => {
  const app = createApp({ environment: "test", logLevel: "silent" });

  it("returns a contract-valid liveness response", async () => {
    const response = await request(app).get("/health/live").expect(200);
    const health = healthResponseSchema.parse(response.body);

    expect(health.service).toBe("api");
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("returns a stable not-found error", async () => {
    const response = await request(app).get("/missing").expect(404);

    expect(response.body).toEqual({
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "Resource not found",
      },
    });
  });

  it("reports dependency readiness without pretending checks are implemented", async () => {
    const response = await request(app).get("/api/v1/health/ready").expect(200);
    const health = healthResponseSchema.parse(response.body);

    expect(health.checks).toEqual({
      database: "not_configured",
      queue: "not_configured",
    });
  });

  it("exposes versioned system information", async () => {
    const response = await request(app).get("/api/v1/system/info").expect(200);

    expect(response.body).toMatchObject({
      name: "Autrilo Automation Product",
      phase: 14,
    });
  });

  it("returns a sanitized error for malformed JSON", async () => {
    const response = await request(app)
      .post("/api/v1/system/info")
      .set("content-type", "application/json")
      .send('{"broken":')
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.requestId).toBeTruthy();
  });

  it("publishes the versioned OpenAPI contract", async () => {
    const response = await request(app).get("/api/v1/openapi.json").expect(200);

    expect(response.body.openapi).toBe("3.1.0");
    expect(response.body.paths).toHaveProperty("/organizations");
  });
});
