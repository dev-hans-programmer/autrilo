import { createHash, randomUUID } from "node:crypto";

import type { Run, RunSnapshot } from "@autrilo/domain";
import type { BrowserSession } from "@autrilo/execution";
import { InMemoryControlPlaneRepository } from "@autrilo/persistence";
import type { Locator } from "@autrilo/workflow";
import { describe, expect, it } from "vitest";

import type { ArtifactStore } from "../src/artifact-store.js";
import type { BrowserSessionFactory } from "../src/playwright-session.js";
import { EnvironmentSecretProvider, RunExecutor } from "../src/run-executor.js";

class FakeBrowserFactory implements BrowserSessionFactory {
  sessions = 0;

  async create() {
    this.sessions += 1;
    return new FakeBrowserSession();
  }
  async isReady() {
    return true;
  }
  async close() {}
}

class FakeBrowserSession implements BrowserSession {
  async useContext() {}
  async goto() {}
  async click() {}
  async fill() {}
  async selectOption() {}
  async hover() {}
  async press() {}
  async dragAndDrop() {}
  async scroll() {}
  async uploadFile() {}
  async download() {
    return { filename: "report.csv", contentType: "text/csv", bytes: new Uint8Array([1]) };
  }
  async waitForTimeout() {}
  async waitForLoadState() {}
  async waitForUrl() {}
  async waitFor() {}
  async textContent(locator: Locator) {
    return locator.by === "text" ? locator.value : "result";
  }
  async inputValue() {
    return "value";
  }
  async screenshot() {
    return new Uint8Array([1, 2, 3]);
  }
  async close() {}
}

class MemoryArtifactStore implements ArtifactStore {
  async initialize() {}
  async put(input: Parameters<ArtifactStore["put"]>[0]) {
    return {
      storageKey: `${input.runId}/${input.artifactId}.png`,
      byteSize: input.bytes.byteLength,
      checksum: createHash("sha256").update(input.bytes).digest("hex"),
    };
  }
  async isReady() {
    return true;
  }
}

describe("run executor", () => {
  it("executes every dataset row and persists attempts, steps, outputs and artifacts", async () => {
    const repository = new InMemoryControlPlaneRepository();
    const scope = { organizationId: randomUUID(), projectId: randomUUID(), runId: randomUUID() };
    const run = buildRun(scope);
    const snapshot = buildSnapshot(scope);
    repository.runs.set(run.id, run);
    repository.runSnapshots.set(run.id, snapshot);
    const browsers = new FakeBrowserFactory();
    const executor = new RunExecutor(
      repository,
      browsers,
      new MemoryArtifactStore(),
      new EnvironmentSecretProvider({}),
      "worker-test",
    );

    await expect(executor.execute(scope)).resolves.toBe("succeeded");
    const execution = await repository.getRunExecution(scope);

    expect(execution?.status).toBe("succeeded");
    expect(execution?.attempts).toHaveLength(2);
    expect(execution?.attempts[0]).toMatchObject({
      caseIndex: 0,
      datasetRowIndex: 0,
      status: "succeeded",
      outputs: { heading: "result" },
    });
    expect(execution?.attempts[0]?.steps).toHaveLength(3);
    expect(execution?.attempts[0]?.artifacts).toHaveLength(3);
    expect(
      execution?.attempts[0]?.artifacts.find((artifact) => artifact.name === "result"),
    ).toMatchObject({
      kind: "screenshot",
      byteSize: 3,
    });
    expect(browsers.sessions).toBe(2);
  });

  it("refuses duplicate execution claims", async () => {
    const repository = new InMemoryControlPlaneRepository();
    const scope = { organizationId: randomUUID(), projectId: randomUUID(), runId: randomUUID() };
    repository.runs.set(scope.runId, buildRun(scope));
    repository.runSnapshots.set(scope.runId, buildSnapshot(scope));
    const executor = new RunExecutor(
      repository,
      new FakeBrowserFactory(),
      new MemoryArtifactStore(),
      new EnvironmentSecretProvider({}),
      "worker-test",
    );

    await expect(executor.execute(scope)).resolves.toBe("succeeded");
    await expect(executor.execute(scope)).resolves.toBe("ignored");
  });

  it("resolves only explicit environment secret references", async () => {
    const provider = new EnvironmentSecretProvider({ TEST_PASSWORD: "safe-value" });

    await expect(provider.resolve("env://TEST_PASSWORD", "password")).resolves.toBe("safe-value");
    await expect(provider.resolve("vault://password", "password")).rejects.toThrow(
      "not configured",
    );
    await expect(provider.resolve("env://lowercase", "password")).rejects.toThrow("invalid");
    await expect(provider.resolve("env://MISSING", "password")).rejects.toThrow("unavailable");
  });
});

function buildRun(scope: { organizationId: string; projectId: string; runId: string }): Run {
  const timestamp = new Date().toISOString();
  return {
    id: scope.runId,
    organizationId: scope.organizationId,
    projectId: scope.projectId,
    applicationId: randomUUID(),
    environmentId: randomUUID(),
    workflowId: randomUUID(),
    workflowVersion: 1,
    datasetId: randomUUID(),
    datasetVersion: 1,
    status: "accepted",
    idempotencyKey: "test",
    requestHash: "a".repeat(64),
    requestedBy: "tester",
    queueJobId: `run-${scope.runId}`,
    workerId: "worker-test",
    createdAt: timestamp,
    queuedAt: timestamp,
    acceptedAt: timestamp,
    startedAt: null,
    finishedAt: null,
  };
}

function buildSnapshot(scope: {
  organizationId: string;
  projectId: string;
  runId: string;
}): RunSnapshot {
  return {
    id: randomUUID(),
    ...scope,
    manifestHash: "b".repeat(64),
    createdAt: new Date().toISOString(),
    manifest: {
      schemaVersion: 1,
      application: {
        id: randomUUID(),
        version: 1,
        allowedDomains: ["https://example.com"],
        pluginPackage: null,
        pluginVersion: null,
      },
      environment: {
        id: randomUUID(),
        revision: 1,
        baseUrl: "https://example.com",
        variables: {},
        secretReferences: {},
      },
      execution: { browser: "chromium", authState: null },
      workflow: {
        id: randomUUID(),
        version: 1,
        sourceRevision: 1,
        definition: {
          schemaVersion: 1,
          steps: [
            { id: "open", type: "goto", url: "/search?q={{data.query}}" },
            {
              id: "extract",
              type: "extractText",
              locator: { by: "role", role: "heading" },
              saveAs: "heading",
            },
            { id: "capture", type: "screenshot", name: "result" },
          ],
        },
      },
      dataset: {
        id: randomUUID(),
        version: 1,
        sourceRevision: 1,
        contentHash: "c".repeat(64),
        rowCount: 2,
        definition: { schemaVersion: 1, rows: [{ query: "one" }, { query: "two" }] },
      },
    },
  };
}
