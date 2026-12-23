export type RunStatus =
  "pending" | "queued" | "accepted" | "running" | "succeeded" | "failed" | "cancelled";

export interface Run {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  environmentId: string;
  workflowId: string;
  workflowVersion: number;
  datasetId: string | null;
  datasetVersion: number | null;
  status: RunStatus;
  idempotencyKey: string;
  requestHash: string;
  requestedBy: string;
  queueJobId: string | null;
  workerId: string | null;
  createdAt: string;
  queuedAt: string | null;
  acceptedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunManifest {
  schemaVersion: 1;
  application: {
    id: string;
    version: number;
    allowedDomains: string[];
    pluginPackage: string | null;
    pluginVersion: string | null;
  };
  environment: {
    id: string;
    revision: number;
    baseUrl: string;
    variables: Record<string, string>;
    secretReferences: Record<string, string>;
  };
  workflow: {
    id: string;
    version: number;
    sourceRevision: number;
    definition: WorkflowDefinition;
  };
  dataset: {
    id: string;
    version: number;
    sourceRevision: number;
    contentHash: string;
    rowCount: number;
    definition: DatasetDefinition;
  } | null;
}

export interface RunSnapshot {
  id: string;
  runId: string;
  organizationId: string;
  projectId: string;
  manifest: RunManifest;
  manifestHash: string;
  createdAt: string;
}

export interface RunCreation {
  run: Run;
  snapshot: RunSnapshot;
  created: boolean;
}

export interface RunPage {
  items: Run[];
  nextCursor?: string;
}

export interface RunDispatch {
  outboxId: string;
  runId: string;
  organizationId: string;
  projectId: string;
  attempt: number;
}
import type { DatasetDefinition } from "@flits/dataset";
import type { WorkflowDefinition } from "@flits/workflow";
