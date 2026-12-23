import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Client } from "minio";

export interface ArtifactStoreInput {
  organizationId: string;
  projectId: string;
  runId: string;
  attemptId: string;
  artifactId: string;
  extension: string;
  bytes: Uint8Array;
}

export interface StoredArtifact {
  storageKey: string;
  byteSize: number;
  checksum: string;
}

export interface ArtifactStore {
  initialize(): Promise<void>;
  put(input: ArtifactStoreInput): Promise<StoredArtifact>;
  isReady(): Promise<boolean>;
}

export interface ObjectStorageClient {
  bucketExists(bucket: string): Promise<boolean>;
  makeBucket(bucket: string): Promise<unknown>;
  putObject(
    bucket: string,
    key: string,
    bytes: Buffer,
    size: number,
    metadata: Record<string, string>,
  ): Promise<unknown>;
}

export class FileArtifactStore implements ArtifactStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async put(input: ArtifactStoreInput): Promise<StoredArtifact> {
    await this.initialize();
    const storageKey = artifactKey(input);
    const target = resolve(this.root, storageKey);
    if (!target.startsWith(`${this.root}/`)) throw new Error("Artifact path escaped its root");
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, input.bytes, { flag: "wx" });
    return {
      storageKey,
      byteSize: input.bytes.byteLength,
      checksum: createHash("sha256").update(input.bytes).digest("hex"),
    };
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async isReady(): Promise<boolean> {
    try {
      await access(this.root);
      return true;
    } catch {
      return false;
    }
  }
}

export class ObjectArtifactStore implements ArtifactStore {
  private readonly client: ObjectStorageClient;
  private readonly bucket: string;
  private initialization: Promise<void> | undefined;

  constructor(options: {
    endpoint: string;
    accessKey: string;
    secretKey: string;
    bucket: string;
    client?: ObjectStorageClient | undefined;
  }) {
    const endpoint = new URL(options.endpoint);
    if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
      throw new Error("Object storage endpoint must use HTTP(S)");
    }
    if (endpoint.pathname !== "/") throw new Error("Object storage endpoint cannot contain a path");
    this.bucket = options.bucket;
    this.client =
      options.client ??
      new Client({
        endPoint: endpoint.hostname,
        port: endpoint.port ? Number(endpoint.port) : endpoint.protocol === "https:" ? 443 : 80,
        useSSL: endpoint.protocol === "https:",
        accessKey: options.accessKey,
        secretKey: options.secretKey,
        pathStyle: true,
      });
  }

  async put(input: ArtifactStoreInput): Promise<StoredArtifact> {
    await this.initialize();
    const storageKey = artifactKey(input);
    const checksum = createHash("sha256").update(input.bytes).digest("hex");
    await this.client.putObject(
      this.bucket,
      storageKey,
      Buffer.from(input.bytes),
      input.bytes.byteLength,
      { "Content-Type": contentType(input.extension), "x-amz-meta-sha256": checksum },
    );
    return { storageKey, byteSize: input.bytes.byteLength, checksum };
  }

  initialize(): Promise<void> {
    this.initialization ??= this.ensureBucket();
    return this.initialization;
  }

  async isReady(): Promise<boolean> {
    try {
      await this.initialize();
      return this.client.bucketExists(this.bucket);
    } catch {
      return false;
    }
  }

  private async ensureBucket(): Promise<void> {
    if (!(await this.client.bucketExists(this.bucket))) {
      try {
        await this.client.makeBucket(this.bucket);
      } catch (error) {
        if (!isExistingBucketError(error)) throw error;
      }
    }
  }
}

function artifactKey(input: ArtifactStoreInput): string {
  return [
    input.organizationId,
    input.projectId,
    input.runId,
    input.attemptId,
    `${input.artifactId}.${safeExtension(input.extension)}`,
  ].join("/");
}

function safeExtension(value: string): string {
  if (!/^[a-z0-9]{1,10}$/.test(value)) throw new Error("Artifact extension is invalid");
  return value;
}

function contentType(extension: string): string {
  return extension === "png" ? "image/png" : "application/octet-stream";
}

function isExistingBucketError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "BucketAlreadyOwnedByYou" || error.code === "BucketAlreadyExists")
  );
}
