import {
  applicationListResponseSchema,
  applicationRegistrationSchema,
  environmentSchema,
  environmentListResponseSchema,
  organizationListResponseSchema,
  organizationSchema,
  projectListResponseSchema,
  projectSchema,
} from "@autrilo/contracts";
import { ControlPlaneService } from "@autrilo/domain";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const actorId = "user-123";

describe("control-plane API", () => {
  let repository: InMemoryControlPlaneRepository;
  let service: ControlPlaneService;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    repository = new InMemoryControlPlaneRepository();
    service = new ControlPlaneService(repository);
    app = createApp({ environment: "test", logLevel: "silent", controlPlane: service });
  });

  it("requires an actor identity for mutations", async () => {
    const response = await request(app)
      .post("/api/v1/organizations")
      .send({ slug: "acme", name: "Acme" })
      .expect(401);

    expect(response.body.error).toMatchObject({
      code: "AUTHENTICATION_ERROR",
      message: expect.stringContaining("x-autrilo-actor-id"),
    });
  });

  it("registers a tenant-scoped application and environment with audit context", async () => {
    const organization = await createOrganization();
    const project = await createProject(organization.id);

    const registrationResponse = await request(app)
      .post(applicationsPath(organization.id, project.id))
      .set("x-autrilo-actor-id", actorId)
      .set("x-request-id", "request-register-youtube")
      .send({
        slug: "youtube",
        name: "YouTube",
        allowedDomains: ["https://youtube.com", "https://YOUTUBE.com/"],
        plugin: { package: "@autrilo/youtube", version: "1.0.0" },
      })
      .expect(201);
    const registration = applicationRegistrationSchema.parse(registrationResponse.body);

    expect(registration.version.allowedDomains).toEqual(["https://youtube.com"]);
    expect(registration.application.currentVersion).toBe(1);

    const environmentResponse = await request(app)
      .post(
        `${applicationsPath(organization.id, project.id)}/${registration.application.id}/environments`,
      )
      .set("x-autrilo-actor-id", actorId)
      .send({
        name: "production",
        baseUrl: "https://youtube.com/",
        variables: { locale: "en-IN" },
        secretReferences: { account: "vault://youtube/account" },
      })
      .expect(201);
    const environment = environmentSchema.parse(environmentResponse.body);

    expect(environment.baseUrl).toBe("https://youtube.com");

    const fetched = await request(app)
      .get(`${applicationsPath(organization.id, project.id)}/${registration.application.id}`)
      .expect(200);
    expect(fetched.body).toEqual(registration);

    expect(repository.auditEvents.map((event) => event.action)).toEqual([
      "organization.created",
      "project.created",
      "application.registered",
      "environment.created",
    ]);
    expect(repository.auditEvents[2]).toMatchObject({
      actorId,
      data: { requestId: "request-register-youtube" },
    });
  });

  it("provides cursor pagination and rejects invalid cursors", async () => {
    const organization = await createOrganization();
    const project = await createProject(organization.id);
    await registerApplication(organization.id, project.id, "linkedin");
    await registerApplication(organization.id, project.id, "youtube");

    const firstResponse = await request(app)
      .get(applicationsPath(organization.id, project.id))
      .query({ limit: 1 })
      .expect(200);
    const first = applicationListResponseSchema.parse(firstResponse.body);

    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();

    const secondResponse = await request(app)
      .get(applicationsPath(organization.id, project.id))
      .query({ limit: 1, cursor: first.nextCursor })
      .expect(200);
    const second = applicationListResponseSchema.parse(secondResponse.body);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.application.id).not.toBe(first.items[0]?.application.id);

    const invalid = await request(app)
      .get(applicationsPath(organization.id, project.id))
      .query({ cursor: "not-a-cursor" })
      .expect(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("lists organizations, projects and application environments for UI discovery", async () => {
    const firstOrganization = await createOrganization();
    const firstProject = await createProject(firstOrganization.id);
    const application = await registerApplication(firstOrganization.id, firstProject.id, "youtube");
    const environmentResponse = await request(app)
      .post(
        `${applicationsPath(firstOrganization.id, firstProject.id)}/${application.application.id}/environments`,
      )
      .set("x-autrilo-actor-id", actorId)
      .send({ name: "production", baseUrl: "https://youtube.com" })
      .expect(201);
    const environment = environmentSchema.parse(environmentResponse.body);

    const organizations = organizationListResponseSchema.parse(
      (await request(app).get("/api/v1/organizations").expect(200)).body,
    );
    expect(organizations.items.map((item) => item.id)).toContain(firstOrganization.id);

    const projects = projectListResponseSchema.parse(
      (await request(app).get(`/api/v1/organizations/${firstOrganization.id}/projects`).expect(200))
        .body,
    );
    expect(projects.items).toEqual([firstProject]);

    const environments = environmentListResponseSchema.parse(
      (
        await request(app)
          .get(
            `${applicationsPath(firstOrganization.id, firstProject.id)}/${application.application.id}/environments`,
          )
          .expect(200)
      ).body,
    );
    expect(environments.items).toEqual([environment]);
  });

  it("returns stable validation, conflict and tenant-scope errors", async () => {
    const organization = await createOrganization();
    const duplicate = await request(app)
      .post("/api/v1/organizations")
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "acme", name: "Another Acme" })
      .expect(409);
    expect(duplicate.body.error.code).toBe("CONFLICT");

    const project = await createProject(organization.id);
    const invalid = await request(app)
      .post(applicationsPath(organization.id, project.id))
      .set("x-autrilo-actor-id", actorId)
      .send({
        slug: "youtube",
        name: "YouTube",
        allowedDomains: ["https://youtube.com/watch"],
      })
      .expect(400);
    expect(invalid.body.error).toMatchObject({
      code: "VALIDATION_ERROR",
      message: expect.stringContaining("origins"),
    });

    const registration = await registerApplication(organization.id, project.id, "youtube");
    const wrongTenant = await request(app)
      .get(`${applicationsPath(randomUUID(), project.id)}/${registration.application.id}`)
      .expect(404);
    expect(wrongTenant.body.error.code).toBe("RESOURCE_NOT_FOUND");
  });

  it("reports database readiness through the same repository boundary", async () => {
    const response = await request(app).get("/api/v1/health/ready").expect(200);
    expect(response.body.checks.database).toBe("ok");
  });

  async function createOrganization() {
    const response = await request(app)
      .post("/api/v1/organizations")
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "acme", name: "Acme" })
      .expect(201);
    return organizationSchema.parse(response.body);
  }

  async function createProject(organizationId: string) {
    const response = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug: "web", name: "Web automation" })
      .expect(201);
    return projectSchema.parse(response.body);
  }

  async function registerApplication(organizationId: string, projectId: string, slug: string) {
    const response = await request(app)
      .post(applicationsPath(organizationId, projectId))
      .set("x-autrilo-actor-id", actorId)
      .send({ slug, name: slug, allowedDomains: [`https://${slug}.com`] })
      .expect(201);
    return applicationRegistrationSchema.parse(response.body);
  }
});

function applicationsPath(organizationId: string, projectId: string): string {
  return `/api/v1/organizations/${organizationId}/projects/${projectId}/applications`;
}
