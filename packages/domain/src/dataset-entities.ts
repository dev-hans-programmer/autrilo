import type { DatasetDefinition } from "@autrilo/dataset";

export interface Dataset {
  id: string;
  organizationId: string;
  projectId: string;
  slug: string;
  name: string;
  draftRevision: number;
  draftDefinition: DatasetDefinition;
  currentVersion: number | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface DatasetVersion {
  id: string;
  organizationId: string;
  projectId: string;
  datasetId: string;
  version: number;
  sourceRevision: number;
  definition: DatasetDefinition;
  contentHash: string;
  rowCount: number;
  byteSize: number;
  publishedBy: string;
  createdAt: string;
}

export interface DatasetPublication {
  dataset: Dataset;
  version: DatasetVersion;
}

export interface DatasetPage {
  items: Dataset[];
  nextCursor?: string;
}
