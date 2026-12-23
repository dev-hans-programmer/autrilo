import {
  applicationRegistrationSchema,
  organizationSchema,
  projectSchema,
  workflowListResponseSchema,
  workflowPublicationSchema,
  workflowSchema,
} from "@autrilo/contracts";
import { ControlPlaneService } from "@autrilo/domain";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const actorId = "workflow-author";
const loginDefinition = {
  schemaVersion: 1 as const,
  steps: [
    { id: "open-login", type: "goto" as const, url: "/login" },
    {
      id: "enter-email",
      type: "fill" as const,
      locator: { by: "label" as const, value: "Email" },
      value: "{{data.email}}",
    },
    {
      id: "submit",
      type: "click" as const,
      locator: { by: "role" as const, role: "button", name: "Sign in" },
    },
  ],
};

describe("workflow authoring API", () => {
  let repository: InMemoryControlPlaneRepository;
  let app: ReturnType<typeof createApp>;
  let collectionPath: string;

  beforeEach(async () => {
    repository = new InMemoryControlPlaneRepository();
    app = createApp({
      environment: "test",
      logLevel: "silent",
      controlPlane: new ControlPlaneService(repository),
    });
    collectionPath = await bootstrapApplication();
  });

  it("creates, revises and publishes immutable workflow versions", async () => {
    const createResponse = await request(app)
      .post(collectionPath)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "login", name: "Login", definition: loginDefinition })
      .expect(201);
    const created = workflowSchema.parse(createResponse.body);
    expect(created).toMatchObject({ draftRevision: 1, currentVersion: null });

    const revisedDefinition = {
      ...loginDefinition,
      steps: [
        ...loginDefinition.steps,
        {
          id: "verify-heading",
          type: "assertText" as const,
          locator: { by: "role" as const, role: "heading" },
          expected: "Welcome",
          match: "contains" as const,
        },
      ],
    };
    const updateResponse = await request(app)
      .put(`${collectionPath}/${created.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, name: "Login and verify", definition: revisedDefinition })
      .expect(200);
    const updated = workflowSchema.parse(updateResponse.body);
    expect(updated).toMatchObject({ draftRevision: 2, name: "Login and verify" });

    const publishResponse = await request(app)
      .post(`${collectionPath}/${created.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .set("x-request-id", "publish-login-v1")
      .send({ expectedRevision: 2 })
      .expect(201);
    const publication = workflowPublicationSchema.parse(publishResponse.body);
    expect(publication.version).toMatchObject({
      version: 1,
      sourceRevision: 2,
      applicationVersion: 1,
      publishedBy: actorId,
    });
    expect(publication.version.definition).toEqual(revisedDefinition);

    const fetched = await request(app)
      .get(`${collectionPath}/${created.id}/versions/1`)
      .expect(200);
    expect(workflowPublicationSchema.parse(fetched.body).version).toEqual(publication.version);
    expect(repository.auditEvents.map((event) => event.action).slice(-3)).toEqual([
      "workflow.created",
      "workflow.draft.updated",
      "workflow.published",
    ]);
    expect(repository.auditEvents.at(-1)?.data.requestId).toBe("publish-login-v1");
  });

  it("prevents stale edits and duplicate publication of an unchanged draft", async () => {
    const workflow = await createWorkflow("login", "Login");
    await request(app)
      .put(`${collectionPath}/${workflow.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, definition: loginDefinition })
      .expect(200);

    const stale = await request(app)
      .put(`${collectionPath}/${workflow.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, definition: loginDefinition })
      .expect(409);
    expect(stale.body.error).toMatchObject({
      code: "CONFLICT",
      details: { currentRevision: 2 },
    });

    await request(app)
      .post(`${collectionPath}/${workflow.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 2 })
      .expect(201);
    const duplicate = await request(app)
      .post(`${collectionPath}/${workflow.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 2 })
      .expect(409);
    expect(duplicate.body.error.message).toContain("already published");
  });

  it("rejects semantically unsafe definitions", async () => {
    const response = await request(app)
      .post(collectionPath)
      .set("x-autrilo-actor-id", actorId)
      .send({
        slug: "unsafe",
        name: "Unsafe",
        definition: {
          schemaVersion: 1,
          steps: [{ id: "unsafe", type: "goto", url: "javascript:alert(1)" }],
        },
      })
      .expect(400);

    expect(response.body.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "UNSAFE_URL", path: "steps.0.url" }] },
    });
  });

  it("lists workflows with cursor pagination", async () => {
    await createWorkflow("login", "Login");
    await createWorkflow("search", "Search");

    const firstResponse = await request(app).get(collectionPath).query({ limit: 1 }).expect(200);
    const first = workflowListResponseSchema.parse(firstResponse.body);
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();

    const secondResponse = await request(app)
      .get(collectionPath)
      .query({ limit: 1, cursor: first.nextCursor })
      .expect(200);
    const second = workflowListResponseSchema.parse(secondResponse.body);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  async function createWorkflow(slug: string, name: string) {
    const response = await request(app)
      .post(collectionPath)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug, name, definition: loginDefinition })
      .expect(201);
    return workflowSchema.parse(response.body);
  }

  async function bootstrapApplication(): Promise<string> {
    const organizationResponse = await request(app)
      .post("/api/v1/organizations")
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "demo", name: "Demo" })
      .expect(201);
    const organization = organizationSchema.parse(organizationResponse.body);
    const projectResponse = await request(app)
      .post(`/api/v1/organizations/${organization.id}/projects`)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "web", name: "Web" })
      .expect(201);
    const project = projectSchema.parse(projectResponse.body);
    const applicationResponse = await request(app)
      .post(`/api/v1/organizations/${organization.id}/projects/${project.id}/applications`)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "youtube", name: "YouTube", allowedDomains: ["https://youtube.com"] })
      .expect(201);
    const application = applicationRegistrationSchema.parse(applicationResponse.body);
    return `/api/v1/organizations/${organization.id}/projects/${project.id}/applications/${application.application.id}/workflows`;
  }
});
