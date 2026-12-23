import { createReadStream } from "node:fs";
import { access, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import type { Readable } from "node:stream";

import { Client } from "minio";

export interface ArtifactContentReader {
  open(storageKey: string): Promise<Readable>;
  remove(storageKey: string): Promise<void>;
}

export class FileArtifactContentReader implements ArtifactContentReader {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async open(storageKey: string): Promise<Readable> {
    const target = resolve(this.root, storageKey);
    if (!target.startsWith(`${this.root}/`)) throw new Error("Artifact path escaped its root");
    await access(target);
    return createReadStream(target);
  }

  async remove(storageKey: string): Promise<void> {
    const target = resolve(this.root, storageKey);
    if (!target.startsWith(`${this.root}/`)) throw new Error("Artifact path escaped its root");
    await unlink(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export class ObjectArtifactContentReader implements ArtifactContentReader {
  private readonly client: Client;

  constructor(
    private readonly options: {
      endpoint: string;
      accessKey: string;
      secretKey: string;
      bucket: string;
    },
  ) {
    const endpoint = new URL(options.endpoint);
    this.client = new Client({
      endPoint: endpoint.hostname,
      port: endpoint.port ? Number(endpoint.port) : endpoint.protocol === "https:" ? 443 : 80,
      useSSL: endpoint.protocol === "https:",
      accessKey: options.accessKey,
      secretKey: options.secretKey,
      pathStyle: true,
    });
  }

  open(storageKey: string): Promise<Readable> {
    return this.client.getObject(this.options.bucket, storageKey);
  }

  async remove(storageKey: string): Promise<void> {
    await this.client.removeObject(this.options.bucket, storageKey);
  }
}
