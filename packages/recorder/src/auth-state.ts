import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const version = "v1";

export function sealAuthState(state: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const encrypted = Buffer.concat([cipher.update(state, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    version,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function openAuthState(token: string, secret: string): string {
  const [tokenVersion, iv, tag, encrypted] = token.split(".");
  if (tokenVersion !== version || !iv || !tag || !encrypted)
    throw new Error("Authentication state token is invalid");
  const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function key(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}
