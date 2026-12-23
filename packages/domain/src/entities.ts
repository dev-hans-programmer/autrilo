export interface Organization {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
}

export interface Project {
  id: string;
  organizationId: string;
  slug: string;
  name: string;
  createdAt: string;
}

export interface Application {
  id: string;
  organizationId: string;
  projectId: string;
  slug: string;
  name: string;
  draftRevision: number;
  currentVersion: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface ApplicationVersion {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  version: number;
  allowedDomains: string[];
  pluginPackage: string | null;
  pluginVersion: string | null;
  createdAt: string;
}

export interface ApplicationRegistration {
  application: Application;
  version: ApplicationVersion;
}

export interface Environment {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  name: string;
  baseUrl: string;
  variables: Record<string, string>;
  secretReferences: Record<string, string>;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  organizationId: string;
  projectId: string | null;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface ApplicationCursor {
  createdAt: string;
  id: string;
}

export interface ApplicationPage {
  items: ApplicationRegistration[];
  nextCursor?: string;
}

export interface OrganizationPage {
  items: Organization[];
  nextCursor?: string;
}

export interface ProjectPage {
  items: Project[];
  nextCursor?: string;
}

export interface EnvironmentPage {
  items: Environment[];
  nextCursor?: string;
}
import type { WorkflowDefinition } from "@autrilo/workflow";

export interface Workflow {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  slug: string;
  name: string;
  draftRevision: number;
  draftDefinition: WorkflowDefinition;
  currentVersion: number | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface WorkflowVersion {
  id: string;
  organizationId: string;
  projectId: string;
  applicationId: string;
  workflowId: string;
  applicationVersion: number;
  version: number;
  sourceRevision: number;
  definition: WorkflowDefinition;
  publishedBy: string;
  createdAt: string;
}

export interface WorkflowPublication {
  workflow: Workflow;
  version: WorkflowVersion;
}

export interface WorkflowPage {
  items: Workflow[];
  nextCursor?: string;
}
