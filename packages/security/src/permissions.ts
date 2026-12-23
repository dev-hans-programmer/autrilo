import type { OrganizationRole, Permission, ProjectRole } from "./model.js";

const organizationPermissions: Record<OrganizationRole, ReadonlySet<Permission>> = {
  owner: new Set([
    "organization:manage",
    "organization:audit",
    "project:manage",
    "project:view",
    "automation:edit",
    "run:execute",
    "secret:manage",
    "artifact:read",
    "retention:manage",
  ]),
  admin: new Set([
    "organization:manage",
    "organization:audit",
    "project:manage",
    "project:view",
    "automation:edit",
    "run:execute",
    "secret:manage",
    "artifact:read",
    "retention:manage",
  ]),
  member: new Set([]),
  auditor: new Set(["organization:audit", "project:view", "artifact:read"]),
};

const projectPermissions: Record<ProjectRole, ReadonlySet<Permission>> = {
  admin: new Set([
    "project:manage",
    "project:view",
    "automation:edit",
    "run:execute",
    "secret:manage",
    "artifact:read",
    "retention:manage",
  ]),
  editor: new Set(["project:view", "automation:edit", "run:execute", "artifact:read"]),
  runner: new Set(["project:view", "run:execute", "artifact:read"]),
  viewer: new Set(["project:view", "artifact:read"]),
};

export function roleAllows(
  permission: Permission,
  organizationRole: OrganizationRole,
  projectRole?: ProjectRole,
): boolean {
  return (
    organizationPermissions[organizationRole].has(permission) ||
    (projectRole ? projectPermissions[projectRole].has(permission) : false)
  );
}
