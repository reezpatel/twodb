import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { createWorkspace } from "../src/identity/workspaces.js";
import { ExtensionAuthService, ExtensionAuthError, extensionRedirectUri, pkceChallenge, ExtensionAuthRateLimit, pluginScope } from "../src/identity/extension-auth.js";

async function setup(run: (db: ConsoleDatabase, workspaceId: string, userId: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-extension-auth-"));
  const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "console.sqlite") });
  try {
    await migrate(db);
    const userId = "extension-owner";
    await db.insertInto("console_user").values({ id: userId, name: "Owner", is_superadmin: 0, created_at: new Date().toISOString() }).execute();
    const created = await createWorkspace(db, userId, "Bookmarks");
    assert.ok(created.body.workspace);
    await run(db, created.body.workspace.workspace_id, userId);
  } finally {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("Console extension PKCE", () => {
  it("accepts any HTTPS or loopback public-client callback and rejects unsafe redirects", () => {
    const uri = "https://any-third-party.example/oauth/callback";
    assert.equal(extensionRedirectUri(uri), uri);
    assert.equal(extensionRedirectUri("https://abcdefabcdefabcdefabcdefabcdefab.chromiumapp.org/"), "https://abcdefabcdefabcdefabcdefabcdefab.chromiumapp.org/");
    assert.equal(extensionRedirectUri("http://localhost:3000/callback"), "http://localhost:3000/callback");
    assert.equal(extensionRedirectUri("http://127.0.0.1:5000/callback"), "http://127.0.0.1:5000/callback");
    // First-party native apps: only the listed scheme AND host, any path.
    assert.equal(extensionRedirectUri("inkeep://auth"), "inkeep://auth");
    assert.equal(extensionRedirectUri("inkeep://auth/"), "inkeep://auth/");
    assert.equal(extensionRedirectUri("inkeep://auth?x=1"), "inkeep://auth?x=1");
    for (const candidate of [
      "http://app.example/callback",
      "javascript:alert(1)",
      "file:///tmp/callback",
      "https://user:pass@app.example/callback",
      "https://app.example/callback#secret",
      // A listed scheme on a different host, an unlisted custom scheme, and credentials/fragment on a native callback are all refused.
      "inkeep://evil",
      "inkeep://auth.evil.example",
      "otherapp://auth",
      "inkeep://user:pass@auth",
      "inkeep://auth#secret",
    ])
      assert.throws(() => extensionRedirectUri(candidate), (error: unknown) => error instanceof ExtensionAuthError && error.code === "invalid_redirect");
    assert.equal(pkceChallenge(randomBytes(32).toString("base64url")).length, 43);
    assert.throws(() => pkceChallenge("plain"));
  });

  it("stores only hashes and consumes a correct grant exactly once", async () => {
    await setup(async (db, workspaceId, userId) => {
      const service = new ExtensionAuthService(db);
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const granted = await service.authorize({ redirectUri: "https://extension.chromiumapp.org/", codeChallenge: challenge, workspaceId, userId, clientName: "Chrome" });
      const row = await db.selectFrom("extension_auth_grant").selectAll().executeTakeFirstOrThrow();
      assert.ok(!row.code_hash.includes(granted.code));
      assert.ok(!row.challenge_hash.includes(challenge));
      const exchanged = await service.exchange({ code: granted.code, codeVerifier: verifier });
      assert.equal(exchanged.workspace.id, workspaceId);
      await assert.rejects(service.exchange({ code: granted.code, codeVerifier: verifier }), /Invalid or expired/);
    });
  });

  it("rejects a wrong verifier and expired grants", async () => {
    await setup(async (db, workspaceId, userId) => {
      let time = new Date("2026-01-01T00:00:00.000Z");
      const service = new ExtensionAuthService(db, () => time);
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const wrong = await service.authorize({ redirectUri: "https://extension.chromiumapp.org/", codeChallenge: challenge, workspaceId, userId, clientName: "Chrome" });
      await assert.rejects(service.exchange({ code: wrong.code, codeVerifier: randomBytes(32).toString("base64url") }), /Invalid or expired/);
      const expired = await service.authorize({ redirectUri: "https://extension.chromiumapp.org/", codeChallenge: challenge, workspaceId, userId, clientName: "Chrome" });
      time = new Date(time.getTime() + 11 * 60_000);
      await assert.rejects(service.exchange({ code: expired.code, codeVerifier: verifier }), /Invalid or expired/);
    });
  });

  it("validates consent-bound plugin scope", () => {
    assert.deepEqual(pluginScope(undefined), ["inkeep"]);
    assert.deepEqual(pluginScope('["toolkit","two-router"]'), ["toolkit", "two-router"]);
    assert.deepEqual(pluginScope("toolkit,two-router,toolkit"), ["toolkit", "two-router"]);
    assert.throws(() => pluginScope([]));
    assert.throws(() => pluginScope(["../admin"]));
  });

  it("limits repeated public exchanges", () => {
    const limiter = new ExtensionAuthRateLimit(2, 1000);
    assert.equal(limiter.check("ip"), true);
    assert.equal(limiter.check("ip"), true);
    assert.equal(limiter.check("ip"), false);
  });
});
