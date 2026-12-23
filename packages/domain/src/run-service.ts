import { createHash, randomUUID } from "node:crypto";

import type { DatasetRepository } from "./dataset-repository.js";
import { DomainError } from "./errors.js";
import type { AuditEvent } from "./entities.js";
import type { ControlPlaneRepository, MutationContext } from "./repository.js";
import type {
  Run,
  RunCreation,
  RunExecutionDetails,
  RunManifest,
  RunPage,
  RunSnapshot,
  RunConfiguration,
} from "./run-entities.js";
import type { RunDispatchQueue, RunRepository, RunScope } from "./run-repository.js";

export interface TriggerRunInput {
  applicationId: string;
  environmentId: string;
  workflowId: string;
  workflowVersion: number;
  browser: "chromium" | "firefox" | "webkit";
  authState?: string | undefined;
  dataset?: { datasetId: string; version: number } | undefined;
}

export class RunService {
  constructor(
    private readonly controlPlane: ControlPlaneRepository,
    private readonly datasets: DatasetRepository,
    private readonly runs: RunRepository,
  ) {}

  async triggerRun(
    scope: RunScope,
    input: TriggerRunInput,
    idempotencyKey: string,
    context: MutationContext,
  ): Promise<RunCreation> {
    const workflow = await this.controlPlane.getWorkflowVersion({
      ...scope,
      applicationId: input.applicationId,
      workflowId: input.workflowId,
      version: input.workflowVersion,
    });
    if (!workflow) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow version not found");
    const [applicationVersion, environment, dataset] = await Promise.all([
      this.controlPlane.getApplicationVersion({
        ...scope,
        applicationId: input.applicationId,
        version: workflow.version.applicationVersion,
      }),
      this.controlPlane.getEnvironment({
        ...scope,
        applicationId: input.applicationId,
        environmentId: input.environmentId,
      }),
      input.dataset
        ? this.datasets.getDatasetVersion({
            ...scope,
            datasetId: input.dataset.datasetId,
            version: input.dataset.version,
          })
        : Promise.resolve(null),
    ]);
    if (!applicationVersion) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Application version not found");
    }
    if (!environment) throw new DomainError("RESOURCE_NOT_FOUND", "Environment not found");
    if (input.dataset && !dataset) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Dataset version not found");
    }
    assertTrustedEnvironment(environment.baseUrl, applicationVersion.allowedDomains);
    assertTenantSecretReferences(scope, environment.secretReferences);

    const manifest: RunManifest = {
      schemaVersion: 1,
      application: {
        id: input.applicationId,
        version: applicationVersion.version,
        allowedDomains: applicationVersion.allowedDomains,
        pluginPackage: applicationVersion.pluginPackage,
        pluginVersion: applicationVersion.pluginVersion,
      },
      environment: {
        id: environment.id,
        revision: environment.revision,
        baseUrl: environment.baseUrl,
        variables: environment.variables,
        secretReferences: environment.secretReferences,
      },
      execution: { browser: input.browser, authState: input.authState ?? null },
      workflow: {
        id: workflow.workflow.id,
        version: workflow.version.version,
        sourceRevision: workflow.version.sourceRevision,
        definition: workflow.version.definition,
      },
      dataset: dataset
        ? {
            id: dataset.dataset.id,
            version: dataset.version.version,
            sourceRevision: dataset.version.sourceRevision,
            contentHash: dataset.version.contentHash,
            rowCount: dataset.version.rowCount,
            definition: dataset.version.definition,
          }
        : null,
    };
    const createdAt = new Date().toISOString();
    const runId = randomUUID();
    const manifestHash = hash(manifest);
    const run: Run = {
      id: runId,
      ...scope,
      applicationId: input.applicationId,
      environmentId: input.environmentId,
      workflowId: input.workflowId,
      workflowVersion: input.workflowVersion,
      datasetId: input.dataset?.datasetId ?? null,
      datasetVersion: input.dataset?.version ?? null,
      status: "pending",
      idempotencyKey,
      requestHash: hash({ input, manifestHash }),
      requestedBy: context.actorId,
      queueJobId: null,
      workerId: null,
      createdAt,
      queuedAt: null,
      acceptedAt: null,
      startedAt: null,
      finishedAt: null,
    };
    const snapshot: RunSnapshot = {
      id: randomUUID(),
      runId,
      ...scope,
      manifest,
      manifestHash,
      createdAt,
    };
    return this.runs.createRun({
      run,
      snapshot,
      outboxId: randomUUID(),
      auditEvent: createAuditEvent(scope, context, runId, {
        idempotencyKey,
        manifestHash,
        workflowVersion: input.workflowVersion,
        datasetVersion: input.dataset?.version ?? null,
      }),
    });
  }

  async saveRunConfiguration(
    scope: RunScope,
    input: Omit<
      RunConfiguration,
      "id" | "organizationId" | "projectId" | "createdBy" | "createdAt" | "updatedAt"
    >,
    context: MutationContext,
  ): Promise<RunConfiguration> {
    const [workflow, environment, dataset] = await Promise.all([
      this.controlPlane.getWorkflow({
        ...scope,
        applicationId: input.applicationId,
        workflowId: input.workflowId,
      }),
      this.controlPlane.getEnvironment({
        ...scope,
        applicationId: input.applicationId,
        environmentId: input.environmentId,
      }),
      input.datasetId
        ? this.datasets.getDataset({ ...scope, datasetId: input.datasetId })
        : Promise.resolve(null),
    ]);
    if (!workflow) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");
    if (!environment) throw new DomainError("RESOURCE_NOT_FOUND", "Environment not found");
    if (input.datasetId && !dataset) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
    }
    const timestamp = new Date().toISOString();
    return this.runs.saveRunConfiguration({
      id: randomUUID(),
      ...scope,
      ...input,
      createdBy: context.actorId,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  listRunConfigurations(scope: RunScope & { applicationId: string }): Promise<RunConfiguration[]> {
    return this.runs.listRunConfigurations(scope);
  }

  async getRun(scope: RunScope & { runId: string }): Promise<RunCreation> {
    const run = await this.runs.getRun(scope);
    if (!run) throw new DomainError("RESOURCE_NOT_FOUND", "Run not found");
    return run;
  }

  async listRuns(
    scope: RunScope,
    options: { limit: number; cursor?: string | undefined },
  ): Promise<RunPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    const records = await this.runs.listRuns({ ...scope, limit: options.limit + 1, cursor });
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

  async getRunExecution(scope: RunScope & { runId: string }): Promise<RunExecutionDetails> {
    const execution = await this.runs.getRunExecution(scope);
    if (!execution) throw new DomainError("RESOURCE_NOT_FOUND", "Run not found");
    return execution;
  }
}

export class RunOutboxDispatcher {
  constructor(
    private readonly repository: RunRepository,
    private readonly queue: RunDispatchQueue,
  ) {}

  async dispatchPending(limit = 50): Promise<{ dispatched: number; failed: number }> {
    const pending = await this.repository.listPendingRunDispatches(limit);
    let dispatched = 0;
    let failed = 0;
    for (const item of pending) {
      try {
        const job = await this.queue.dispatch(item);
        await this.repository.markRunDispatched({
          outboxId: item.outboxId,
          runId: item.runId,
          queueJobId: job.jobId,
          dispatchedAt: new Date().toISOString(),
        });
        dispatched += 1;
      } catch (error) {
        await this.repository.markRunDispatchFailed({
          outboxId: item.outboxId,
          error: error instanceof Error ? error.message.slice(0, 1_000) : "Unknown dispatch error",
          attemptedAt: new Date().toISOString(),
        });
        failed += 1;
      }
    }
    return { dispatched, failed };
  }

  isReady(): Promise<boolean> {
    return this.queue.isReady();
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}

function assertTrustedEnvironment(baseUrl: string, allowedDomains: string[]): void {
  const origin = new URL(baseUrl).origin;
  if (!allowedDomains.includes(origin)) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Environment base URL is outside the application version's trusted origins",
      { origin },
    );
  }
}

function assertTenantSecretReferences(scope: RunScope, references: Record<string, string>): void {
  for (const [name, reference] of Object.entries(references)) {
    if (!reference.startsWith("vault://")) continue;
    const expectedPrefix = `vault://${scope.organizationId}/${scope.projectId}/`;
    if (!reference.startsWith(expectedPrefix)) {
      throw new DomainError(
        "VALIDATION_ERROR",
        `Secret reference '${name}' belongs to another tenant`,
      );
    }
  }
}

function createAuditEvent(
  scope: RunScope,
  context: MutationContext,
  resourceId: string,
  data: Record<string, unknown>,
): AuditEvent {
  return {
    id: randomUUID(),
    ...scope,
    actorId: context.actorId,
    action: "run.triggered",
    resourceType: "run",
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

function hash(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(",")}}`;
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

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
