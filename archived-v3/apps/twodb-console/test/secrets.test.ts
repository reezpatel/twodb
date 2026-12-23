import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { encryptSecret, decryptSecret } from "../src/security/secrets.js";

describe("versioned credential envelopes", () => {
  it("round-trips credentials and detects tampering", () => {
    const secret = "test-only-console-secret";
    const encoded = encryptSecret("postgres://user:password@localhost/db", secret);
    assert.ok(encoded.startsWith("v1:"));
    assert.equal(decryptSecret(encoded, secret), "postgres://user:password@localhost/db");
    const bytes = Buffer.from(encoded.slice(3), "base64url");
    bytes[bytes.length - 1] ^= 1;
    const tampered = `v1:${bytes.toString("base64url")}`;
    assert.throws(() => decryptSecret(tampered, secret));
    assert.throws(() => decryptSecret(encoded, "another-secret"));
  });
});
