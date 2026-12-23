import type { RecorderEvent, RecorderSession } from "@flits/contracts";
import { recorderSessionSchema } from "@flits/contracts";
import { ControlPlaneService } from "@flits/domain";
import { InMemoryControlPlaneRepository } from "@flits/persistence";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  RecorderEventListener,
  RecorderScope,
  RecorderSessionManager,
  StartRecorderSessionInput,
} from "@flits/recorder";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import { createApp } from "../src/app.js";
import { attachRecorderWebSocketServer } from "../src/recorder-websocket.js";

const actorId = "recorder-tester";
const sessionId = "6fa1a74e-0399-40f1-a435-259f9ec6bcbc";

describe("recorder session API", () => {
  let manager: FakeRecorderManager;
  let app: ReturnType<typeof createApp>;
  let scope: RecorderScope;

  beforeEach(async () => {
    manager = new FakeRecorderManager();
    app = createApp({
      environment: "test",
      logLevel: "silent",
      controlPlane: new ControlPlaneService(new InMemoryControlPlaneRepository()),
      recorder: manager,
    });

    const organization = (
      await request(app)
        .post("/api/v1/organizations")
        .set("x-flits-actor-id", actorId)
        .send({ slug: "acme", name: "Acme" })
        .expect(201)
    ).body as { id: string };
    const project = (
      await request(app)
        .post(`/api/v1/organizations/${organization.id}/projects`)
        .set("x-flits-actor-id", actorId)
        .send({ slug: "web", name: "Web" })
        .expect(201)
    ).body as { id: string };
    const registration = (
      await request(app)
        .post(`/api/v1/organizations/${organization.id}/projects/${project.id}/applications`)
        .set("x-flits-actor-id", actorId)
        .send({
          slug: "store",
          name: "Store",
          allowedDomains: ["https://store.example.com"],
        })
        .expect(201)
    ).body as { application: { id: string } };
    scope = {
      organizationId: organization.id,
      projectId: project.id,
      applicationId: registration.application.id,
    };
  });

  it("starts a scoped browser session with the registered origin policy", async () => {
    const response = await request(app)
      .post(collectionPath(scope))
      .set("x-flits-actor-id", actorId)
      .send({ startUrl: "https://store.example.com/products" })
      .expect(201);

    const session = recorderSessionSchema.parse(response.body);
    expect(session.status).toBe("recording");
    expect(manager.start).toHaveBeenCalledWith(
      expect.objectContaining({
        ...scope,
        allowedOrigins: ["https://store.example.com"],
        createdBy: actorId,
        viewport: { width: 1440, height: 900 },
      }),
    );
    await request(app)
      .get(collectionPath(scope))
      .expect(200, { items: [session] });
    await request(app)
      .get(`${collectionPath(scope)}/${sessionId}/steps`)
      .expect(200, { items: [] });
  });

  it("requires actor identity for recorder mutations", async () => {
    await request(app)
      .post(collectionPath(scope))
      .send({ startUrl: "https://store.example.com" })
      .expect(401);
  });

  it("controls and navigates an existing recorder session", async () => {
    await request(app)
      .post(collectionPath(scope))
      .set("x-flits-actor-id", actorId)
      .send({ startUrl: "https://store.example.com" })
      .expect(201);

    const paused = await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/pause`)
      .set("x-flits-actor-id", actorId)
      .expect(200);
    expect(paused.body.status).toBe("paused");

    await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/navigate`)
      .set("x-flits-actor-id", actorId)
      .send({ url: "https://store.example.com/cart" })
      .expect(200);
    expect(manager.navigate).toHaveBeenCalledWith(
      scope,
      sessionId,
      "https://store.example.com/cart",
    );
  });

  it("replays the sequenced lifecycle buffer over WebSocket", async () => {
    await request(app)
      .post(collectionPath(scope))
      .set("x-flits-actor-id", actorId)
      .send({ startUrl: "https://store.example.com" })
      .expect(201);
    const server = createServer(app);
    const sockets = attachRecorderWebSocketServer(server, manager, { warn: vi.fn() });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    const url = `ws://127.0.0.1:${address.port}${collectionPath(scope)}/${sessionId}/events`;
    const socket = new WebSocket(url);

    const event = await new Promise<RecorderEvent>((resolve, reject) => {
      socket.once("message", (data) => resolve(JSON.parse(data.toString()) as RecorderEvent));
      socket.once("error", reject);
    });

    expect(event).toMatchObject({ sequence: 1, sessionId, type: "session.created" });
    socket.terminate();
    for (const client of sockets.clients) client.terminate();
    await new Promise<void>((resolve) => sockets.close(() => resolve()));
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
});

class FakeRecorderManager implements RecorderSessionManager {
  value: RecorderSession | null = null;
  eventItems: RecorderEvent[] = [];
  listeners = new Set<RecorderEventListener>();
  readonly start = vi.fn(async (input: StartRecorderSessionInput) => {
    const now = new Date().toISOString();
    this.value = {
      id: sessionId,
      organizationId: input.organizationId,
      projectId: input.projectId,
      applicationId: input.applicationId,
      environmentId: input.environmentId ?? null,
      status: "recording",
      browserMode: "local-window",
      currentUrl: input.startUrl,
      viewport: input.viewport,
      stepCount: 0,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      failure: null,
    };
    this.eventItems = [
      {
        sequence: 1,
        sessionId,
        type: "session.created",
        timestamp: now,
        data: { startUrl: input.startUrl },
      },
    ];
    return this.value;
  });
  readonly navigate = vi.fn(async (_scope: RecorderScope, _sessionId: string, url: string) => {
    if (!this.value) return null;
    this.value = { ...this.value, currentUrl: url };
    return this.value;
  });

  list(scope: RecorderScope) {
    return this.value && sameScope(this.value, scope) ? [this.value] : [];
  }
  get(scope: RecorderScope, id: string) {
    return this.value && this.value.id === id && sameScope(this.value, scope) ? this.value : null;
  }
  async pause(scope: RecorderScope, id: string) {
    return this.changeStatus(scope, id, "paused");
  }
  async resume(scope: RecorderScope, id: string) {
    return this.changeStatus(scope, id, "recording");
  }
  async stop(scope: RecorderScope, id: string) {
    return this.changeStatus(scope, id, "stopped");
  }
  subscribe(_sessionId: string, listener: RecorderEventListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  events(_sessionId: string): RecorderEvent[] {
    return this.eventItems;
  }
  steps(_sessionId: string) {
    return [];
  }
  async close() {}

  private changeStatus(
    scope: RecorderScope,
    id: string,
    status: RecorderSession["status"],
  ): RecorderSession | null {
    const value = this.get(scope, id);
    if (!value) return null;
    this.value = { ...value, status };
    return this.value;
  }
}

function sameScope(session: RecorderSession, scope: RecorderScope) {
  return (
    session.organizationId === scope.organizationId &&
    session.projectId === scope.projectId &&
    session.applicationId === scope.applicationId
  );
}

function collectionPath(scope: RecorderScope) {
  return `/api/v1/organizations/${scope.organizationId}/projects/${scope.projectId}/applications/${scope.applicationId}/recorder-sessions`;
}
