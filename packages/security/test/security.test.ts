import { describe, expect, it } from "vitest";

import {
  ArtifactUrlSigner,
  hashPassword,
  roleAllows,
  SecretCipher,
  SecurityService,
  verifyPassword,
  type Principal,
  type OrganizationInvitation,
  type SecurityRepository,
  type SecurityError,
} from "../src/index.js";

describe("security primitives", () => {
  it("hashes passwords with a unique salt and verifies without retaining plaintext", async () => {
    const first = await hashPassword("SecurePassword123");
    const second = await hashPassword("SecurePassword123");
    expect(first).not.toBe(second);
    expect(first).not.toContain("SecurePassword123");
    await expect(verifyPassword("SecurePassword123", first)).resolves.toBe(true);
    await expect(verifyPassword("wrong", first)).resolves.toBe(false);
  });

  it("binds encrypted secrets to their tenant context", () => {
    const cipher = new SecretCipher("test-vault-key-with-at-least-32-characters");
    const encrypted = cipher.encrypt("top-secret", "org-a:project-a:secret-a");
    expect(JSON.stringify(encrypted)).not.toContain("top-secret");
    expect(cipher.decrypt(encrypted, "org-a:project-a:secret-a")).toBe("top-secret");
    expect(() => cipher.decrypt(encrypted, "org-b:project-a:secret-a")).toThrow();
  });

  it("signs short-lived artifact URLs and rejects tampering and expiry", () => {
    const signer = new ArtifactUrlSigner("test-artifact-key-with-at-least-32-characters");
    const now = Date.now();
    const expires = Math.floor(now / 1_000) + 300;
    const signature = signer.sign("/tenant-a/artifact-a", expires);
    expect(signer.verify("/tenant-a/artifact-a", expires, signature, now)).toBe(true);
    expect(signer.verify("/tenant-b/artifact-a", expires, signature, now)).toBe(false);
    expect(signer.verify("/tenant-a/artifact-a", expires, signature, now + 301_000)).toBe(false);
  });

  it("keeps organization and project permissions distinct", () => {
    expect(roleAllows("secret:manage", "member", "viewer")).toBe(false);
    expect(roleAllows("run:execute", "member", "runner")).toBe(true);
    expect(roleAllows("organization:manage", "admin")).toBe(true);
    expect(roleAllows("automation:edit", "auditor", "viewer")).toBe(false);
  });
});

describe("tenant authorization", () => {
  const principal: Principal = {
    user: {
      id: "user-a",
      email: "user@example.com",
      name: "User",
      status: "active",
      emailVerifiedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    sessionId: "session-a",
    sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  };

  it("returns not-found before evaluating a foreign tenant project", async () => {
    const repository = {
      getOrganizationMembership: async (organizationId: string) =>
        organizationId === "org-a"
          ? {
              organizationId,
              userId: "user-a",
              role: "owner" as const,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
          : null,
      projectExists: async (organizationId: string, projectId: string) =>
        organizationId === "org-a" && projectId === "project-a",
      getProjectMembership: async () => null,
    } as unknown as SecurityRepository;
    const service = new SecurityService(
      repository,
      "test-vault-key-with-at-least-32-characters",
      new ArtifactUrlSigner("test-artifact-key-with-at-least-32-characters"),
    );
    await expect(
      service.authorize(principal, "org-a", "foreign-project", "project:view"),
    ).rejects.toMatchObject<Partial<SecurityError>>({ code: "NOT_FOUND" });
    await expect(
      service.authorize(principal, "org-b", "project-a", "project:view"),
    ).rejects.toMatchObject<Partial<SecurityError>>({ code: "NOT_FOUND" });
  });

  it("creates hashed, expiring invitation tokens and binds project grants", async () => {
    let persistedTokenHash = "";
    const repository = {
      projectExists: async () => true,
      createInvitation: async (invitation: OrganizationInvitation) => {
        persistedTokenHash = invitation.tokenHash;
        return invitation;
      },
    } as unknown as SecurityRepository;
    const service = new SecurityService(
      repository,
      "test-vault-key-with-at-least-32-characters",
      new ArtifactUrlSigner("test-artifact-key-with-at-least-32-characters"),
    );
    const created = await service.createInvitation(
      principal,
      "org-a",
      {
        email: "Invitee@Example.com",
        organizationRole: "member",
        projectRoles: [{ projectId: "project-a", role: "runner" }],
        expiresInDays: 7,
      },
      { requestId: "request-a" },
    );
    expect(created.token.length).toBeGreaterThan(32);
    expect(persistedTokenHash).not.toBe(created.token);
    expect(created.invitation).not.toHaveProperty("tokenHash");
    expect(created.invitation.email).toBe("invitee@example.com");
    expect(created.invitation.projectRoles).toEqual([{ projectId: "project-a", role: "runner" }]);
  });

  it("removes an organization member with an auditable revocation", async () => {
    let removedUserId = "";
    let auditAction = "";
    const repository = {
      getOrganizationMembership: async () => ({
        organizationId: "org-a",
        userId: "user-b",
        role: "member" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      removeOrganizationMembership: async (
        _organizationId: string,
        userId: string,
        event: { action: string },
      ) => {
        removedUserId = userId;
        auditAction = event.action;
      },
    } as unknown as SecurityRepository;
    const service = new SecurityService(
      repository,
      "test-vault-key-with-at-least-32-characters",
      new ArtifactUrlSigner("test-artifact-key-with-at-least-32-characters"),
    );
    await service.removeOrganizationMember(principal, "org-a", "user-b", {
      requestId: "request-a",
    });
    expect(removedUserId).toBe("user-b");
    expect(auditAction).toBe("membership.organization.removed");
  });

  it("refuses to remove the final organization owner", async () => {
    const repository = {
      getOrganizationMembership: async () => ({
        organizationId: "org-a",
        userId: "user-b",
        role: "owner" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      countOrganizationOwners: async () => 1,
    } as unknown as SecurityRepository;
    const service = new SecurityService(
      repository,
      "test-vault-key-with-at-least-32-characters",
      new ArtifactUrlSigner("test-artifact-key-with-at-least-32-characters"),
    );
    await expect(
      service.removeOrganizationMember(principal, "org-a", "user-b", {
        requestId: "request-a",
      }),
    ).rejects.toMatchObject<Partial<SecurityError>>({ code: "CONFLICT" });
  });
});
