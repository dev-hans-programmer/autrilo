import type { DatasetDefinition } from "@autrilo/dataset";

import type { AuditEvent } from "./entities.js";
import type { Dataset, DatasetPublication } from "./dataset-entities.js";

export interface DatasetScope {
  organizationId: string;
  projectId: string;
}

export interface DatasetIdentity extends DatasetScope {
  datasetId: string;
}

export interface CreateDatasetRecord {
  dataset: Dataset;
  auditEvent: AuditEvent;
}

export interface UpdateDatasetDraftRecord extends DatasetIdentity {
  expectedRevision: number;
  name?: string | undefined;
  definition: DatasetDefinition;
  updatedAt: string;
  auditEvent: AuditEvent;
}

export interface PublishDatasetRecord extends DatasetIdentity {
  expectedRevision: number;
  versionId: string;
  contentHash: string;
  rowCount: number;
  byteSize: number;
  publishedBy: string;
  createdAt: string;
  auditEvent: AuditEvent;
}

export interface DatasetRepository {
  createDataset(record: CreateDatasetRecord): Promise<Dataset>;
  updateDatasetDraft(record: UpdateDatasetDraftRecord): Promise<Dataset>;
  publishDataset(record: PublishDatasetRecord): Promise<DatasetPublication>;
  getDataset(scope: DatasetIdentity): Promise<Dataset | null>;
  getDatasetVersion(
    scope: DatasetIdentity & { version: number },
  ): Promise<DatasetPublication | null>;
  listDatasets(
    scope: DatasetScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Dataset[]>;
}
