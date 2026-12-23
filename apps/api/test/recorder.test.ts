import type {
  RecordedStep,
  RecorderEvent,
  RecorderSession,
  WorkflowDefinition,
} from "@autrilo/contracts";
import { recorderSessionSchema } from "@autrilo/contracts";
import { ControlPlaneService } from "@autrilo/domain";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  RecorderEventListener,
  RecorderLiveElementListener,
  RecorderLiveFrameListener,
  RecorderScope,
  RecorderSessionManager,
  StartRecorderSessionInput,
} from "@autrilo/recorder";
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
        .set("x-autrilo-actor-id", actorId)
        .send({ slug: "acme", name: "Acme" })
        .expect(201)
    ).body as { id: string };
    const project = (
      await request(app)
        .post(`/api/v1/organizations/${organization.id}/projects`)
        .set("x-autrilo-actor-id", actorId)
        .send({ slug: "web", name: "Web" })
        .expect(201)
    ).body as { id: string };
    const registration = (
      await request(app)
        .post(`/api/v1/organizations/${organization.id}/projects/${project.id}/applications`)
        .set("x-autrilo-actor-id", actorId)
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
      .set("x-autrilo-actor-id", actorId)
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
      .expect(200, { items: [], revision: 0 });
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
      .set("x-autrilo-actor-id", actorId)
      .send({ startUrl: "https://store.example.com" })
      .expect(201);

    const paused = await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/pause`)
      .set("x-autrilo-actor-id", actorId)
      .expect(200);
    expect(paused.body.status).toBe("paused");

    await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/navigate`)
      .set("x-autrilo-actor-id", actorId)
      .send({ url: "https://store.example.com/cart" })
      .expect(200);
    expect(manager.navigate).toHaveBeenCalledWith(
      scope,
      sessionId,
      "https://store.example.com/cart",
    );

    await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/assertion-picker`)
      .set("x-autrilo-actor-id", actorId)
      .expect(200);
    await request(app)
      .delete(`${collectionPath(scope)}/${sessionId}/assertion-picker`)
      .set("x-autrilo-actor-id", actorId)
      .expect(200);
  });

  it("updates the recorder draft and commits it to an idempotent workflow draft", async () => {
    await request(app)
      .post(collectionPath(scope))
      .set("x-autrilo-actor-id", actorId)
      .send({ startUrl: "https://store.example.com" })
      .expect(201);

    const updated = await request(app)
      .put(`${collectionPath(scope)}/${sessionId}/steps`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 0, steps: [recordedGoto()] })
      .expect(200);
    expect(updated.body).toMatchObject({ revision: 1, items: [{ sequence: 1, type: "goto" }] });

    const preview = await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/preview`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1 })
      .expect(200);
    expect(preview.body).toMatchObject({
      summary: { stepCount: 1, assertionCount: 0, pageCount: 1, frameCount: 0 },
    });

    const first = await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/commit`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, name: "Recorded checkout", slug: "recorded-checkout" })
      .expect(201);
    const second = await request(app)
      .post(`${collectionPath(scope)}/${sessionId}/commit`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, name: "Recorded checkout", slug: "recorded-checkout" })
      .expect(200);

    expect(second.body.id).toBe(first.body.id);
  });

  it("replays the sequenced lifecycle buffer over WebSocket", async () => {
    await request(app)
      .post(collectionPath(scope))
      .set("x-autrilo-actor-id", actorId)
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

  it("streams the embedded browser and forwards validated input", async () => {
    await request(app)
      .post(collectionPath(scope))
      .set("x-autrilo-actor-id", actorId)
      .send({ startUrl: "https://store.example.com" })
      .expect(201);
    const server = createServer(app);
    const sockets = attachRecorderWebSocketServer(server, manager, { warn: vi.fn() });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    const socket = new WebSocket(
      `ws://127.0.0.1:${address.port}${collectionPath(scope)}/${sessionId}/live`,
    );
    const messages: Array<{ type: string }> = [];
    await new Promise<void>((resolve, reject) => {
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { type: string };
        messages.push(message);
        if (
          messages.some((item) => item.type === "frame") &&
          messages.some((item) => item.type === "element")
        ) {
          resolve();
        }
      });
      socket.once("error", reject);
    });
    const protocolErrors = new Promise<void>((resolve) => {
      let count = 0;
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { type: string; code?: string };
        if (message.type === "error" && message.code === "INVALID_INPUT" && ++count === 3) {
          resolve();
        }
      });
    });
    socket.send("not-json");
    socket.send(JSON.stringify({ type: "unknown" }));
    socket.send(Buffer.from("binary-input"));
    await protocolErrors;
    socket.send(
      JSON.stringify({
        type: "pointer",
        action: "down",
        x: 120,
        y: 80,
        button: "left",
        buttons: 1,
        clickCount: 1,
      }),
    );
    await vi.waitFor(() => expect(manager.dispatchInput).toHaveBeenCalledTimes(1));

    expect(messages.slice(0, 3).map((message) => message.type)).toEqual([
      "ready",
      "frame",
      "element",
    ]);
    expect(messages.filter((message) => message.type === "error")).toHaveLength(3);
    expect(manager.dispatchInput).toHaveBeenCalledWith(
      scope,
      sessionId,
      expect.objectContaining({ type: "pointer", action: "down", x: 120, y: 80 }),
    );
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
  stepItems: RecordedStep[] = [];
  listeners = new Set<RecorderEventListener>();
  readonly start = vi.fn(async (input: StartRecorderSessionInput) => {
    const now = new Date().toISOString();
    const value: RecorderSession = {
      id: sessionId,
      organizationId: input.organizationId,
      projectId: input.projectId,
      applicationId: input.applicationId,
      environmentId: input.environmentId ?? null,
      status: "recording",
      browserMode: "embedded-stream",
      currentUrl: input.startUrl,
      viewport: input.viewport,
      stepCount: 0,
      stepRevision: 0,
      committedWorkflowId: null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      failure: null,
    };
    this.value = value;
    this.eventItems = [
      {
        sequence: 1,
        sessionId,
        type: "session.created",
        timestamp: now,
        data: { startUrl: input.startUrl },
      },
    ];
    return value;
  });
  readonly navigate = vi.fn(async (_scope: RecorderScope, _sessionId: string, url: string) => {
    if (!this.value) return null;
    this.value = { ...this.value, currentUrl: url };
    return this.value;
  });
  async startAssertionPicker(scope: RecorderScope, id: string) {
    return this.get(scope, id);
  }
  async cancelAssertionPicker(scope: RecorderScope, id: string) {
    return this.get(scope, id);
  }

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
  async subscribeLiveView(
    _scope: RecorderScope,
    _id: string,
    frameListener: RecorderLiveFrameListener,
    elementListener: RecorderLiveElementListener,
  ) {
    queueMicrotask(() =>
      frameListener({
        sequence: 1,
        mimeType: "image/jpeg",
        data: "ZmFrZS1mcmFtZQ==",
        width: 1440,
        height: 900,
        timestamp: 1,
      }),
    );
    queueMicrotask(() =>
      elementListener({
        target: {
          primary: { by: "role", role: "button", name: "Add to cart" },
          candidates: [
            {
              locator: { by: "role", role: "button", name: "Add to cart" },
              score: 95,
              unique: true,
              source: "role",
              reason: "Unique accessible role and name",
            },
          ],
          confidence: "high",
          fingerprint: {
            tag: "button",
            role: "button",
            accessibleName: "Add to cart",
            text: "Add to cart",
            attributes: {},
            cssPath: "button.add-to-cart",
            sensitive: false,
          },
        },
        frame: {
          pageId: "page-1",
          url: "https://store.example.com",
          name: "",
          isMainFrame: true,
        },
      }),
    );
    return async () => undefined;
  }
  readonly dispatchInput = vi.fn(async (scope: RecorderScope, id: string) => this.get(scope, id));
  readonly captureAuthState = vi.fn(async (scope: RecorderScope, id: string) =>
    this.get(scope, id) ? "v1.test.auth.state" : null,
  );
  events(_sessionId: string): RecorderEvent[] {
    return this.eventItems;
  }
  steps(_sessionId: string) {
    return this.stepItems;
  }
  updateSteps(scope: RecorderScope, id: string, expectedRevision: number, steps: RecordedStep[]) {
    const value = this.get(scope, id);
    if (!value) return null;
    this.stepItems = steps.map((step, index) => ({ ...step, sequence: index + 1 }));
    this.value = {
      ...value,
      stepCount: steps.length,
      stepRevision: expectedRevision + 1,
      committedWorkflowId: null,
    };
    return { items: this.stepItems, revision: expectedRevision + 1 };
  }
  compile(scope: RecorderScope, id: string, _expectedRevision: number): WorkflowDefinition | null {
    if (!this.get(scope, id)) return null;
    return {
      schemaVersion: 1,
      steps: [{ id: "navigate-1", type: "goto", url: "https://store.example.com" }],
    };
  }
  beginCommit(scope: RecorderScope, id: string, expectedRevision: number) {
    return this.compile(scope, id, expectedRevision);
  }
  markCommitted(scope: RecorderScope, id: string, _expectedRevision: number, workflowId: string) {
    const value = this.get(scope, id);
    if (!value) return null;
    this.value = { ...value, committedWorkflowId: workflowId };
    return this.value;
  }
  releaseCommit(_scope: RecorderScope, _id: string, _expectedRevision: number) {}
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

function recordedGoto(): RecordedStep {
  return {
    id: "61893bd2-5600-49d0-8c59-8592681a9bea",
    sequence: 1,
    type: "goto",
    description: "Navigate to store",
    url: "https://store.example.com",
    value: null,
    target: null,
    assertion: null,
    frame: {
      pageId: "page-1",
      url: "https://store.example.com",
      name: "",
      isMainFrame: true,
    },
    recordedAt: "2026-12-23T10:00:00.000Z",
  };
}
