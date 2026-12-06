import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const PREFIX = "v1:";

/** Versioned AES-GCM envelope, with a key purpose independent of Better Auth and invocation signing. */
export function encryptSecret(plaintext: string, secret: string): string {
  const key = Buffer.from(hkdfSync("sha256", secret, "twodb-console", "plugin-credential-encryption-v1", 32));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function decryptSecret(encoded: string, secret: string): string {
  if (!encoded.startsWith(PREFIX)) throw new Error("unsupported credential envelope");
  const key = Buffer.from(hkdfSync("sha256", secret, "twodb-console", "plugin-credential-encryption-v1", 32));
  const bytes = Buffer.from(encoded.slice(PREFIX.length), "base64url");
  if (bytes.length < 28) throw new Error("invalid credential envelope");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}
