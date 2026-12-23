import { readFile, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  FileArtifactStore,
  ObjectArtifactStore,
  type ObjectStorageClient,
} from "../src/artifact-store.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe("filesystem artifact store", () => {
  it("writes checksum-addressed metadata beneath its configured root", async () => {
    const root = await mkdtemp(join(tmpdir(), "autrilo-artifacts-"));
    temporaryDirectories.push(root);
    const store = new FileArtifactStore(root);
    const bytes = new Uint8Array([1, 2, 3]);
    const input = {
      organizationId: "organization",
      projectId: "project",
      runId: "run",
      attemptId: "attempt",
      artifactId: "artifact",
      extension: "png",
      bytes,
    };

    const stored = await store.put(input);

    expect(stored).toEqual({
      storageKey: "organization/project/run/attempt/artifact.png",
      byteSize: 3,
      checksum: "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81",
    });
    await expect(readFile(join(root, stored.storageKey))).resolves.toEqual(Buffer.from(bytes));
    await expect(store.put(input)).rejects.toMatchObject({ code: "EEXIST" });
  });

  it("rejects unsafe extensions", async () => {
    const root = await mkdtemp(join(tmpdir(), "autrilo-artifacts-"));
    temporaryDirectories.push(root);
    const store = new FileArtifactStore(root);

    await expect(
      store.put({
        organizationId: "organization",
        projectId: "project",
        runId: "run",
        attemptId: "attempt",
        artifactId: "artifact",
        extension: "../png",
        bytes: new Uint8Array(),
      }),
    ).rejects.toThrow("extension is invalid");
  });
});

describe("object artifact store", () => {
  it("creates its bucket once and uploads checksum metadata", async () => {
    const calls: Array<{ name: string; values: unknown[] }> = [];
    let bucketCreated = false;
    const client: ObjectStorageClient = {
      async bucketExists(bucket) {
        calls.push({ name: "bucketExists", values: [bucket] });
        return bucketCreated;
      },
      async makeBucket(bucket) {
        calls.push({ name: "makeBucket", values: [bucket] });
        bucketCreated = true;
      },
      async putObject(bucket, key, bytes, size, metadata) {
        calls.push({ name: "putObject", values: [bucket, key, bytes, size, metadata] });
      },
    };
    const store = objectStore(client);

    const stored = await store.put({
      organizationId: "organization",
      projectId: "project",
      runId: "run",
      attemptId: "attempt",
      artifactId: "artifact",
      extension: "png",
      bytes: new Uint8Array([1, 2, 3]),
    });

    expect(stored.storageKey).toBe("organization/project/run/attempt/artifact.png");
    expect(calls.map((call) => call.name)).toEqual(["bucketExists", "makeBucket", "putObject"]);
    expect(calls[2]?.values[4]).toMatchObject({
      "Content-Type": "image/png",
      "x-amz-meta-sha256": stored.checksum,
    });
    await expect(store.isReady()).resolves.toBe(true);
    expect(calls.filter((call) => call.name === "bucketExists")).toHaveLength(2);
  });

  it("reports unavailable storage and validates endpoints", async () => {
    const unavailable: ObjectStorageClient = {
      async bucketExists() {
        throw new Error("unavailable");
      },
      async makeBucket() {},
      async putObject() {},
    };
    await expect(objectStore(unavailable).isReady()).resolves.toBe(false);
    expect(
      () =>
        new ObjectArtifactStore({
          endpoint: "ftp://storage.example",
          accessKey: "access",
          secretKey: "secret",
          bucket: "artifacts",
        }),
    ).toThrow("HTTP(S)");
    expect(
      () =>
        new ObjectArtifactStore({
          endpoint: "https://storage.example/path",
          accessKey: "access",
          secretKey: "secret",
          bucket: "artifacts",
        }),
    ).toThrow("cannot contain a path");
  });
});

function objectStore(client: ObjectStorageClient): ObjectArtifactStore {
  return new ObjectArtifactStore({
    endpoint: "http://127.0.0.1:9000",
    accessKey: "access",
    secretKey: "secret",
    bucket: "artifacts",
    client,
  });
}
