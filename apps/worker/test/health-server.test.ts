import { createServer } from "node:net";

import { healthResponseSchema } from "@autrilo/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { startHealthServer } from "../src/health-server.js";

const activeServers: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((server) => server.close()));
});

describe("worker health server", () => {
  it("reports worker liveness", async () => {
    const port = await findAvailablePort();
    const server = startHealthServer({ host: "127.0.0.1", port });
    activeServers.push(server);

    const response = await fetch(`http://127.0.0.1:${port}/health/live`);
    const payload = healthResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(payload.service).toBe("worker");
  });

  it("rejects unknown health routes", async () => {
    const port = await findAvailablePort();
    const server = startHealthServer({ host: "127.0.0.1", port });
    activeServers.push(server);

    const response = await fetch(`http://127.0.0.1:${port}/missing`);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: { code: "RESOURCE_NOT_FOUND" },
    });
  });

  it("reports dependency readiness and uses 503 for unavailable dependencies", async () => {
    const port = await findAvailablePort();
    const server = startHealthServer({
      host: "127.0.0.1",
      port,
      readiness: async () => ({ database: "ok", queue: "unavailable" }),
    });
    activeServers.push(server);

    const response = await fetch(`http://127.0.0.1:${port}/health/ready`);
    const payload = healthResponseSchema.parse(await response.json());

    expect(response.status).toBe(503);
    expect(payload).toMatchObject({
      status: "degraded",
      checks: { database: "ok", queue: "unavailable" },
    });
  });
});

async function findAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Unable to allocate a test port"));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}
