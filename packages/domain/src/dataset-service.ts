import { createHash, randomUUID } from "node:crypto";

import {
  datasetSummary,
  validateDatasetDefinition,
  type DatasetDefinition,
  type JsonValue,
} from "@autrilo/dataset";

import type { Dataset, DatasetPage, DatasetPublication } from "./dataset-entities.js";
import type { DatasetIdentity, DatasetRepository, DatasetScope } from "./dataset-repository.js";
import { DomainError } from "./errors.js";
import type { AuditEvent } from "./entities.js";
import type { MutationContext } from "./repository.js";

export class DatasetService {
  constructor(private readonly repository: DatasetRepository) {}

  async createDataset(
    scope: DatasetScope,
    input: { slug: string; name: string; definition: DatasetDefinition },
    context: MutationContext,
  ): Promise<Dataset> {
    ensureValid(input.definition, false);
    const timestamp = new Date().toISOString();
    const dataset: Dataset = {
      id: randomUUID(),
      ...scope,
      slug: input.slug.trim().toLowerCase(),
      name: input.name.trim(),
      draftRevision: 1,
      draftDefinition: input.definition,
      currentVersion: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedAt: null,
    };
    return this.repository.createDataset({
      dataset,
      auditEvent: auditEvent(scope, context, "dataset.created", dataset.id, {
        slug: dataset.slug,
        draftRevision: 1,
      }),
    });
  }

  updateDatasetDraft(
    scope: DatasetIdentity,
    input: {
      expectedRevision: number;
      name?: string | undefined;
      definition: DatasetDefinition;
    },
    context: MutationContext,
  ): Promise<Dataset> {
    ensureValid(input.definition, false);
    return this.repository.updateDatasetDraft({
      ...scope,
      expectedRevision: input.expectedRevision,
      name: input.name?.trim(),
      definition: input.definition,
      updatedAt: new Date().toISOString(),
      auditEvent: auditEvent(scope, context, "dataset.draft.updated", scope.datasetId, {
        expectedRevision: input.expectedRevision,
      }),
    });
  }

  async publishDataset(
    scope: DatasetIdentity,
    input: { expectedRevision: number },
    context: MutationContext,
  ): Promise<DatasetPublication> {
    const dataset = await this.getDataset(scope);
    if (dataset.draftRevision !== input.expectedRevision) {
      throw revisionConflict(dataset.draftRevision);
    }
    ensureValid(dataset.draftDefinition, true);
    const summary = datasetSummary(dataset.draftDefinition);
    return this.repository.publishDataset({
      ...scope,
      expectedRevision: input.expectedRevision,
      versionId: randomUUID(),
      contentHash: contentHash(dataset.draftDefinition),
      ...summary,
      publishedBy: context.actorId,
      createdAt: new Date().toISOString(),
      auditEvent: auditEvent(scope, context, "dataset.published", scope.datasetId, {
        sourceRevision: input.expectedRevision,
        ...summary,
      }),
    });
  }

  async getDataset(scope: DatasetIdentity): Promise<Dataset> {
    const dataset = await this.repository.getDataset(scope);
    if (!dataset) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
    return dataset;
  }

  async getDatasetVersion(
    scope: DatasetIdentity & { version: number },
  ): Promise<DatasetPublication> {
    const publication = await this.repository.getDatasetVersion(scope);
    if (!publication) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset version not found");
    return publication;
  }

  async listDatasets(
    scope: DatasetScope,
    options: { limit: number; cursor?: string | undefined },
  ): Promise<DatasetPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    const records = await this.repository.listDatasets({
      ...scope,
      limit: options.limit + 1,
      cursor,
    });
    const hasNextPage = records.length > options.limit;
    const items = records.slice(0, options.limit);
    const last = items.at(-1);
    return {
      items,
      ...(hasNextPage && last
        ? { nextCursor: encodeCursor({ createdAt: last.createdAt, id: last.id }) }
        : {}),
    };
  }
}

function ensureValid(definition: DatasetDefinition, forPublication: boolean): void {
  const issues = validateDatasetDefinition(definition, { forPublication });
  if (issues.length > 0) {
    throw new DomainError("VALIDATION_ERROR", "Dataset definition is invalid", { issues });
  }
}

function contentHash(definition: DatasetDefinition): string {
  return createHash("sha256").update(stableStringify(definition)).digest("hex");
}

function stableStringify(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key]!)}`)
    .join(",")}}`;
}

function auditEvent(
  scope: DatasetScope,
  context: MutationContext,
  action: string,
  resourceId: string,
  data: Record<string, unknown>,
): AuditEvent {
  return {
    id: randomUUID(),
    ...scope,
    actorId: context.actorId,
    action,
    resourceType: "dataset",
    resourceId,
    data: {
      ...data,
      requestId: context.requestId,
      ...(context.ipAddress ? { ipAddress: context.ipAddress } : {}),
      ...(context.userAgent ? { userAgent: context.userAgent } : {}),
    },
    createdAt: new Date().toISOString(),
  };
}

function encodeCursor(cursor: { createdAt: string; id: string }): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(value: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      createdAt?: string;
      id?: string;
    };
    if (
      !parsed.id ||
      !uuidPattern.test(parsed.id) ||
      !parsed.createdAt ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error("invalid cursor");
    }
    return { id: parsed.id, createdAt: parsed.createdAt };
  } catch {
    throw new DomainError("VALIDATION_ERROR", "Cursor is invalid", { field: "cursor" });
  }
}

function revisionConflict(currentRevision: number): DomainError {
  return new DomainError("CONFLICT", "Dataset draft revision is stale", { currentRevision });
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
