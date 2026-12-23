import {
  datasetListResponseSchema,
  datasetPublicationSchema,
  datasetSchema,
  organizationSchema,
  projectSchema,
} from "@autrilo/contracts";
import { ControlPlaneService, DatasetService } from "@autrilo/domain";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const actorId = "dataset-author";
const searchRows = {
  schemaVersion: 1 as const,
  rows: [
    { query: "playwright tutorial", locale: "en-IN" },
    { query: "typescript tutorial", locale: "en-US" },
  ],
};

describe("dataset authoring API", () => {
  let repository: InMemoryControlPlaneRepository;
  let app: ReturnType<typeof createApp>;
  let collectionPath: string;

  beforeEach(async () => {
    repository = new InMemoryControlPlaneRepository();
    const controlPlane = new ControlPlaneService(repository);
    app = createApp({
      environment: "test",
      logLevel: "silent",
      controlPlane,
      datasets: new DatasetService(repository),
    });
    collectionPath = await bootstrapProject();
  });

  it("creates, revises and publishes an immutable dataset with integrity metadata", async () => {
    const created = await createDataset("search-inputs", "Search inputs", searchRows);
    const revisedDefinition = {
      ...searchRows,
      rows: [...searchRows.rows, { query: "selenium tutorial", locale: "en-GB" }],
    };
    const updateResponse = await request(app)
      .put(`${collectionPath}/${created.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, definition: revisedDefinition })
      .expect(200);
    expect(datasetSchema.parse(updateResponse.body).draftRevision).toBe(2);

    const publishResponse = await request(app)
      .post(`${collectionPath}/${created.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .set("x-request-id", "publish-search-data-v1")
      .send({ expectedRevision: 2 })
      .expect(201);
    const publication = datasetPublicationSchema.parse(publishResponse.body);

    expect(publication.version).toMatchObject({
      version: 1,
      sourceRevision: 2,
      rowCount: 3,
      publishedBy: actorId,
    });
    expect(publication.version.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(publication.version.byteSize).toBeGreaterThan(100);

    const fetched = await request(app)
      .get(`${collectionPath}/${created.id}/versions/1`)
      .expect(200);
    expect(datasetPublicationSchema.parse(fetched.body).version).toEqual(publication.version);
    expect(repository.auditEvents.map((event) => event.action).slice(-3)).toEqual([
      "dataset.created",
      "dataset.draft.updated",
      "dataset.published",
    ]);
    expect(repository.auditEvents.at(-1)?.data).toMatchObject({
      requestId: "publish-search-data-v1",
      version: 1,
      rowCount: 3,
    });
  });

  it("allows empty drafts but prevents empty publication", async () => {
    const dataset = await createDataset("empty", "Empty draft", {
      schemaVersion: 1,
      rows: [],
    });
    const response = await request(app)
      .post(`${collectionPath}/${dataset.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1 })
      .expect(400);

    expect(response.body.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { issues: [{ code: "EMPTY_DATASET", path: "rows" }] },
    });
  });

  it("rejects inconsistent rows, stale edits and duplicate publication", async () => {
    const invalid = await request(app)
      .post(collectionPath)
      .set("x-autrilo-actor-id", actorId)
      .send({
        slug: "invalid",
        name: "Invalid",
        definition: { schemaVersion: 1, rows: [{ query: "one" }, { query: "two", extra: true }] },
      })
      .expect(400);
    expect(invalid.body.error.details.issues[0].code).toBe("INCONSISTENT_FIELDS");

    const dataset = await createDataset("search", "Search", searchRows);
    await request(app)
      .put(`${collectionPath}/${dataset.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, definition: searchRows })
      .expect(200);
    const stale = await request(app)
      .put(`${collectionPath}/${dataset.id}/draft`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 1, definition: searchRows })
      .expect(409);
    expect(stale.body.error.details.currentRevision).toBe(2);

    await request(app)
      .post(`${collectionPath}/${dataset.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 2 })
      .expect(201);
    const duplicate = await request(app)
      .post(`${collectionPath}/${dataset.id}/publish`)
      .set("x-autrilo-actor-id", actorId)
      .send({ expectedRevision: 2 })
      .expect(409);
    expect(duplicate.body.error.message).toContain("already published");
  });

  it("lists datasets with cursor pagination", async () => {
    await createDataset("first", "First", searchRows);
    await createDataset("second", "Second", searchRows);
    const firstResponse = await request(app).get(collectionPath).query({ limit: 1 }).expect(200);
    const first = datasetListResponseSchema.parse(firstResponse.body);
    expect(first.nextCursor).toBeTruthy();

    const secondResponse = await request(app)
      .get(collectionPath)
      .query({ limit: 1, cursor: first.nextCursor })
      .expect(200);
    const second = datasetListResponseSchema.parse(secondResponse.body);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  it("produces a canonical hash independent of object key order", async () => {
    const first = await createDataset("ordered-a", "Ordered A", {
      schemaVersion: 1,
      rows: [{ query: "playwright", locale: "en-IN" }],
    });
    const second = await createDataset("ordered-b", "Ordered B", {
      schemaVersion: 1,
      rows: [{ locale: "en-IN", query: "playwright" }],
    });

    const publish = async (datasetId: string) => {
      const response = await request(app)
        .post(`${collectionPath}/${datasetId}/publish`)
        .set("x-autrilo-actor-id", actorId)
        .send({ expectedRevision: 1 })
        .expect(201);
      return datasetPublicationSchema.parse(response.body);
    };

    expect((await publish(first.id)).version.contentHash).toBe(
      (await publish(second.id)).version.contentHash,
    );
  });

  async function createDataset(
    slug: string,
    name: string,
    definition: { schemaVersion: 1; rows: Array<Record<string, unknown>> },
  ) {
    const response = await request(app)
      .post(collectionPath)
      .set("x-autrilo-actor-id", actorId)
      .send({ slug, name, definition })
      .expect(201);
    return datasetSchema.parse(response.body);
  }

  async function bootstrapProject(): Promise<string> {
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
    return `/api/v1/organizations/${organization.id}/projects/${project.id}/datasets`;
  }
});
