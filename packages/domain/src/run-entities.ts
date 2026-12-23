import type { DatasetDefinition } from "@autrilo/dataset";
import type { WorkflowDefinition } from "@autrilo/workflow";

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
  execution: {
    browser: "chromium" | "firefox" | "webkit";
    authState: string | null;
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

export type RunAttemptStatus = "running" | "succeeded" | "failed";

export interface RunAttempt {
  id: string;
  runId: string;
  organizationId: string;
  projectId: string;
  caseIndex: number;
  datasetRowIndex: number | null;
  attemptNumber: number;
  status: RunAttemptStatus;
  workerId: string;
  outputs: Record<string, string>;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunStepResult {
  id: string;
  attemptId: string;
  runId: string;
  organizationId: string;
  projectId: string;
  stepId: string;
  stepIndex: number;
  stepType: string;
  status: "succeeded" | "failed";
  output: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export interface RunArtifact {
  id: string;
  attemptId: string;
  runId: string;
  organizationId: string;
  projectId: string;
  stepId: string | null;
  name: string;
  kind: "screenshot" | "download";
  contentType: string;
  storageKey: string;
  byteSize: number;
  checksum: string;
  createdAt: string;
}

export interface RunAttemptDetails extends RunAttempt {
  steps: RunStepResult[];
  artifacts: RunArtifact[];
}

export interface RunExecutionDetails {
  runId: string;
  status: RunStatus;
  attempts: RunAttemptDetails[];
}

export interface RunConfiguration {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  name: string;
  environmentId: string;
  workflowId: string;
  datasetId: string | null;
  browser: "chromium" | "firefox" | "webkit";
  authState: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
