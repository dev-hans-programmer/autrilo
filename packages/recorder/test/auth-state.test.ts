import { describe, expect, it } from "vitest";

import { openAuthState, sealAuthState } from "../src/auth-state.js";

describe("recorder authentication state", () => {
  it("encrypts storage state and rejects a different key", () => {
    const state = JSON.stringify({ cookies: [{ name: "session", value: "secret" }], origins: [] });
    const token = sealAuthState(state, "test-auth-state-encryption-key-000000");

    expect(token).not.toContain("secret");
    expect(openAuthState(token, "test-auth-state-encryption-key-000000")).toBe(state);
    expect(() => openAuthState(token, "different-auth-state-encryption-key")).toThrow();
  });
});
