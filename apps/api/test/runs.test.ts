import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

import {
  applicationRegistrationSchema,
  datasetPublicationSchema,
  datasetSchema,
  environmentSchema,
  organizationSchema,
  projectSchema,
  runCreationSchema,
  runConfigurationSchema,
  runExecutionDetailsSchema,
  runListResponseSchema,
  workflowPublicationSchema,
  workflowSchema,
} from "@autrilo/contracts";
import {
  ControlPlaneService,
  DatasetService,
  RunOutboxDispatcher,
  RunService,
  type RunDispatchQueue,
} from "@autrilo/domain";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";

const actorId = "run-operator";

class RecordingRunQueue implements RunDispatchQueue {
  readonly jobs: Array<{ runId: string; organizationId: string; projectId: string }> = [];

  async dispatch(input: { runId: string; organizationId: string; projectId: string }) {
    this.jobs.push(input);
    return { jobId: `run-${input.runId}` };
  }

  async isReady() {
    return true;
  }

  async close() {}
}

describe("run orchestration API", () => {
  let repository: InMemoryControlPlaneRepository;
  let queue: RecordingRunQueue;
  let app: ReturnType<typeof createApp>;
  let runPath: string;
  let runRequest: {
    applicationId: string;
    environmentId: string;
    workflowId: string;
    workflowVersion: number;
    dataset: { datasetId: string; version: number };
  };

  beforeEach(async () => {
    repository = new InMemoryControlPlaneRepository();
    queue = new RecordingRunQueue();
    const controlPlane = new ControlPlaneService(repository);
    const datasets = new DatasetService(repository);
    const runs = new RunService(repository, repository, repository);
    const runOutbox = new RunOutboxDispatcher(repository, queue);
    app = createApp({
      environment: "test",
      logLevel: "silent",
      controlPlane,
      datasets,
      runs,
      runOutbox,
      artifactReader: {
        open: async () => Readable.from([Buffer.from([1, 2, 3])]),
        remove: async () => undefined,
      },
    });
    ({ runPath, runRequest } = await bootstrapPublishedResources());
  });

  it("captures an immutable manifest and dispatches the run through the outbox", async () => {
    const response = await request(app)
      .post(runPath)
      .set("x-autrilo-actor-id", actorId)
      .set("Idempotency-Key", "youtube-search-001")
      .send(runRequest)
      .expect(202);
    const creation = runCreationSchema.parse(response.body);

    expect(creation).toMatchObject({
      created: true,
      run: { status: "pending", requestedBy: actorId },
      snapshot: {
        manifest: {
          schemaVersion: 1,
          application: { id: runRequest.applicationId, version: 1 },
          environment: { id: runRequest.environmentId, revision: 1 },
          workflow: { id: runRequest.workflowId, version: 1, sourceRevision: 1 },
          dataset: { id: runRequest.dataset.datasetId, version: 1, rowCount: 1 },
        },
      },
    });
    expect(creation.snapshot.manifestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(queue.jobs).toMatchObject([
      {
        runId: creation.run.id,
        organizationId: creation.run.organizationId,
        projectId: creation.run.projectId,
      },
    ]);

    const fetchedResponse = await request(app).get(`${runPath}/${creation.run.id}`).expect(200);
    const fetched = runCreationSchema.parse(fetchedResponse.body);
    expect(fetched.run).toMatchObject({
      status: "queued",
      queueJobId: `run-${creation.run.id}`,
    });
    expect(fetched.snapshot).toEqual(creation.snapshot);
    const execution = runExecutionDetailsSchema.parse(
      (await request(app).get(`${runPath}/${creation.run.id}/execution`).expect(200)).body,
    );
    expect(execution).toEqual({ runId: creation.run.id, status: "queued", attempts: [] });
    expect(repository.auditEvents.at(-1)?.action).toBe("run.triggered");
  });

  it("persists reusable run configurations", async () => {
    const configurationPath = runPath.replace(/\/runs$/, "/run-configurations");
    const created = runConfigurationSchema.parse(
      (
        await request(app)
          .post(configurationPath)
          .set("x-autrilo-actor-id", actorId)
          .send({
            applicationId: runRequest.applicationId,
            name: "Desktop smoke",
            environmentId: runRequest.environmentId,
            workflowId: runRequest.workflowId,
            datasetId: runRequest.dataset.datasetId,
            browser: "firefox",
          })
          .expect(201)
      ).body,
    );

    expect(created).toMatchObject({ name: "Desktop smoke", browser: "firefox" });
    const listed = await request(app)
      .get(configurationPath)
      .query({ applicationId: runRequest.applicationId })
      .expect(200);
    expect(listed.body.items).toEqual([created]);
  });

  it("replays the same request safely and rejects reuse for different input", async () => {
    const submit = () =>
      request(app)
        .post(runPath)
        .set("x-autrilo-actor-id", actorId)
        .set("Idempotency-Key", "stable-key")
        .send(runRequest);
    const first = runCreationSchema.parse((await submit().expect(202)).body);
    const replay = runCreationSchema.parse((await submit().expect(200)).body);

    expect(replay.created).toBe(false);
    expect(replay.run.id).toBe(first.run.id);
    expect(queue.jobs).toHaveLength(1);

    const conflict = await request(app)
      .post(runPath)
      .set("x-autrilo-actor-id", actorId)
      .set("Idempotency-Key", "stable-key")
      .send({ ...runRequest, dataset: undefined })
      .expect(409);
    expect(conflict.body.error.message).toContain("Idempotency key");
  });

  it("serves only artifact content attached to the scoped run", async () => {
    const creation = runCreationSchema.parse(
      (
        await request(app)
          .post(runPath)
          .set("x-autrilo-actor-id", actorId)
          .set("Idempotency-Key", "artifact-content")
          .send(runRequest)
          .expect(202)
      ).body,
    );
    const attemptId = randomUUID();
    const artifactId = randomUUID();
    const timestamp = new Date().toISOString();
    repository.runAttempts.set(attemptId, {
      id: attemptId,
      runId: creation.run.id,
      organizationId: creation.run.organizationId,
      projectId: creation.run.projectId,
      caseIndex: 0,
      datasetRowIndex: 0,
      attemptNumber: 1,
      status: "succeeded",
      workerId: "worker-test",
      outputs: {},
      errorCode: null,
      errorMessage: null,
      startedAt: timestamp,
      finishedAt: timestamp,
    });
    repository.runArtifacts.set(artifactId, {
      id: artifactId,
      attemptId,
      runId: creation.run.id,
      organizationId: creation.run.organizationId,
      projectId: creation.run.projectId,
      stepId: "open",
      name: "001-open-succeeded",
      kind: "screenshot",
      contentType: "image/png",
      storageKey: "scoped/image.png",
      byteSize: 3,
      checksum: "a".repeat(64),
      createdAt: timestamp,
    });

    const content = await request(app)
      .get(`${runPath}/${creation.run.id}/artifacts/${artifactId}/content`)
      .expect("Content-Type", "image/png")
      .expect(200);
    expect(content.body).toEqual(Buffer.from([1, 2, 3]));
    await request(app)
      .get(`${runPath}/${creation.run.id}/artifacts/${randomUUID()}/content`)
      .expect(404);
  });

  it("lists runs and exposes worker acceptance", async () => {
    const first = runCreationSchema.parse(
      (
        await request(app)
          .post(runPath)
          .set("x-autrilo-actor-id", actorId)
          .set("Idempotency-Key", "first")
          .send(runRequest)
          .expect(202)
      ).body,
    );
    await request(app)
      .post(runPath)
      .set("x-autrilo-actor-id", actorId)
      .set("Idempotency-Key", "second")
      .send(runRequest)
      .expect(202);

    const firstPage = runListResponseSchema.parse(
      (await request(app).get(runPath).query({ limit: 1 }).expect(200)).body,
    );
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.nextCursor).toBeTruthy();
    const secondPage = runListResponseSchema.parse(
      (
        await request(app)
          .get(runPath)
          .query({ limit: 1, cursor: firstPage.nextCursor })
          .expect(200)
      ).body,
    );
    expect(secondPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);

    await repository.markRunAccepted({
      runId: first.run.id,
      workerId: "worker-test-1",
      acceptedAt: new Date().toISOString(),
    });
    const accepted = runCreationSchema.parse(
      (await request(app).get(`${runPath}/${first.run.id}`).expect(200)).body,
    );
    expect(accepted.run).toMatchObject({ status: "accepted", workerId: "worker-test-1" });
  });

  it("requires an idempotency key and every explicitly selected publication", async () => {
    await request(app)
      .post(runPath)
      .set("x-autrilo-actor-id", actorId)
      .send(runRequest)
      .expect(400);

    const missingDataset = await request(app)
      .post(runPath)
      .set("x-autrilo-actor-id", actorId)
      .set("Idempotency-Key", "missing-dataset")
      .send({
        ...runRequest,
        dataset: { datasetId: runRequest.dataset.datasetId, version: 99 },
      })
      .expect(404);
    expect(missingDataset.body.error.message).toBe("Dataset version not found");
  });

  async function bootstrapPublishedResources() {
    const organization = organizationSchema.parse(
      (
        await request(app)
          .post("/api/v1/organizations")
          .set("x-autrilo-actor-id", actorId)
          .send({ slug: "demo", name: "Demo" })
          .expect(201)
      ).body,
    );
    const project = projectSchema.parse(
      (
        await request(app)
          .post(`/api/v1/organizations/${organization.id}/projects`)
          .set("x-autrilo-actor-id", actorId)
          .send({ slug: "web", name: "Web" })
          .expect(201)
      ).body,
    );
    const projectPath = `/api/v1/organizations/${organization.id}/projects/${project.id}`;
    const application = applicationRegistrationSchema.parse(
      (
        await request(app)
          .post(`${projectPath}/applications`)
          .set("x-autrilo-actor-id", actorId)
          .send({
            slug: "youtube",
            name: "YouTube",
            allowedDomains: ["https://youtube.com"],
          })
          .expect(201)
      ).body,
    );
    const applicationPath = `${projectPath}/applications/${application.application.id}`;
    const environment = environmentSchema.parse(
      (
        await request(app)
          .post(`${applicationPath}/environments`)
          .set("x-autrilo-actor-id", actorId)
          .send({
            name: "production",
            baseUrl: "https://youtube.com",
            variables: { locale: "en-IN" },
            secretReferences: {
              account: `vault://${organization.id}/${project.id}/${randomUUID()}`,
            },
          })
          .expect(201)
      ).body,
    );
    const workflow = workflowSchema.parse(
      (
        await request(app)
          .post(`${applicationPath}/workflows`)
          .set("x-autrilo-actor-id", actorId)
          .send({
            slug: "search",
            name: "Search",
            definition: { schemaVersion: 1, steps: [{ id: "home", type: "goto", url: "/" }] },
          })
          .expect(201)
      ).body,
    );
    const workflowPublication = workflowPublicationSchema.parse(
      (
        await request(app)
          .post(`${applicationPath}/workflows/${workflow.id}/publish`)
          .set("x-autrilo-actor-id", actorId)
          .send({ expectedRevision: 1 })
          .expect(201)
      ).body,
    );
    const dataset = datasetSchema.parse(
      (
        await request(app)
          .post(`${projectPath}/datasets`)
          .set("x-autrilo-actor-id", actorId)
          .send({
            slug: "queries",
            name: "Queries",
            definition: { schemaVersion: 1, rows: [{ query: "playwright" }] },
          })
          .expect(201)
      ).body,
    );
    const datasetPublication = datasetPublicationSchema.parse(
      (
        await request(app)
          .post(`${projectPath}/datasets/${dataset.id}/publish`)
          .set("x-autrilo-actor-id", actorId)
          .send({ expectedRevision: 1 })
          .expect(201)
      ).body,
    );

    return {
      runPath: `${projectPath}/runs`,
      runRequest: {
        applicationId: application.application.id,
        environmentId: environment.id,
        workflowId: workflow.id,
        workflowVersion: workflowPublication.version.version,
        dataset: { datasetId: dataset.id, version: datasetPublication.version.version },
      },
    };
  }
});
