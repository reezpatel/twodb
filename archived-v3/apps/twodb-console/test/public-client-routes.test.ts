import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDb } from "../src/db/schema.js";
import { createWorkspace } from "../src/identity/workspaces.js";
import { registerExtensionAuth } from "../src/identity/extension-auth-routes.js";

describe("public third-party client routes", () => {
  it("supports arbitrary safe callbacks, state, multi-plugin scopes and legacy Inkeep aliases", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-public-client-"));
    const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "console.sqlite") });
    await migrate(db);
    await db.insertInto("console_user").values({ id: "owner", name: "Owner", is_superadmin: 0, created_at: new Date().toISOString() }).execute();
    const created = await createWorkspace(db, "owner", "Workspace");
    assert.ok(created.body.workspace);
    const workspaceId = created.body.workspace.workspace_id;
    const now = new Date().toISOString();
    for (const id of ["inkeep", "toolkit"]) await db.insertInto("installed_plugin").values({ id, installation_id: id, name: id, version: "1", source: "test", artifact_digest: "x", trust: "internal", manifest_json: "{}", permissions_json: "[]", status: "running", desired_state: "running", desired_version: "1", previous_version: null, active_generation: 1, pg_role: null, pg_schema: null, pg_connection_string: null, data_key: null, created_at: now, updated_at: now, artifact_root: null, signature_key_id: null, provenance_json: null, restart_count: 0, last_exit_code: null, last_exit_signal: null, last_started_at: null }).execute();
    const keys: any[] = [];
    const app = Fastify();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    const deps = { db, apiKeys: { create: async (input: any) => { keys.push(input); return { key: "twodb_sk_test", record: { id: "key-1", pluginIds: input.pluginIds } }; } } as any, user: async () => ({ user: { id: "owner" }, memberships: [{ workspace_id: workspaceId, role: "owner" }] }), workspaceAdmin: async (_req: any, _reply: any, id: string | undefined) => id === workspaceId ? { user: { id: "owner" } } : null };
    await registerExtensionAuth(app, deps);
    await registerExtensionAuth(app, deps, "/api/public-client");
    try {
      assert.deepEqual((await app.inject({ url: "/api/public-client/config" })).json(), { publicClients: true, protocols: ["https:", "http:loopback"], nativeCallbacks: ["inkeep://auth", "engage://auth", "membrain://auth"], pkce: "S256", adminRequired: true });
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const redirectUri = "http://127.0.0.1:7777/oauth/callback?existing=1";
      const authorize = await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri, codeChallenge: challenge, workspaceId, clientName: "Third-party CLI", pluginIds: ["inkeep", "toolkit"], state: "opaque-csrf-state" } });
      assert.equal(authorize.statusCode, 200, authorize.body);
      const callback = new URL(authorize.json().redirectUri);
      assert.equal(callback.searchParams.get("state"), "opaque-csrf-state");
      assert.equal(callback.searchParams.get("existing"), "1");
      const code = callback.searchParams.get("code")!;
      const exchange = await app.inject({ method: "POST", url: "/api/public-client/exchange", payload: { code, codeVerifier: verifier, pluginIds: ["two-router"], redirectUri: "https://evil.example/" } });
      assert.equal(exchange.statusCode, 200, exchange.body);
      assert.deepEqual(keys[0].pluginIds, ["inkeep", "toolkit"], "exchange cannot change the consented scope");
      assert.deepEqual(exchange.json().pluginIds, ["inkeep", "toolkit"]);
      const legacy = await app.inject({ method: "POST", url: "/api/extension-auth/authorize", payload: { redirectUri: "https://any-app.example/callback", codeChallenge: challenge, workspaceId, clientName: "Legacy Inkeep" } });
      assert.equal(legacy.statusCode, 200, legacy.body);
      const missing = await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri: "https://any-app.example/callback", codeChallenge: challenge, workspaceId, clientName: "Missing scope", pluginIds: ["not-installed"] } });
      assert.equal(missing.statusCode, 409);
      const unsafe = await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri: "javascript:alert(1)", codeChallenge: challenge, workspaceId, clientName: "Unsafe" } });
      assert.equal(unsafe.statusCode, 400);
      assert.equal(unsafe.json().error, "invalid_redirect");
      // Native first-party app: the Android client's custom-scheme callback is accepted end to end and
      // the code the Console redirects with exchanges for a key, while a look-alike host is refused.
      const nativeVerifier = randomBytes(32).toString("base64url");
      const native = await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri: "inkeep://auth", codeChallenge: createHash("sha256").update(nativeVerifier).digest("base64url"), workspaceId, clientName: "inkeep-android" } });
      assert.equal(native.statusCode, 200, native.body);
      const nativeCallback = new URL(native.json().redirectUri);
      assert.equal(nativeCallback.protocol, "inkeep:");
      assert.equal(nativeCallback.host, "auth");
      assert.ok(nativeCallback.searchParams.get("code"));
      const nativeExchange = await app.inject({ method: "POST", url: "/api/public-client/exchange", payload: { code: nativeCallback.searchParams.get("code"), codeVerifier: nativeVerifier } });
      assert.equal(nativeExchange.statusCode, 200, nativeExchange.body);
      assert.equal(nativeExchange.json().apiKey, "twodb_sk_test");
      const lookAlike = await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri: "inkeep://auth.evil.example", codeChallenge: challenge, workspaceId, clientName: "Look-alike" } });
      assert.equal(lookAlike.statusCode, 400);
      assert.equal(lookAlike.json().error, "invalid_redirect");
    } finally {
      await app.close(); await db.destroy(); await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
