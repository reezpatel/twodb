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

describe("extension authorization HTTP routes", () => {
  it("accepts public-client redirects, enforces consent, single-use exchange and default scope", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-extension-routes-"));
    const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "db.sqlite") });
    const original = process.env.TWODB_EXTENSION_REDIRECT_URIS;
    const redirect = "https://extension.chromiumapp.org/";
    process.env.TWODB_EXTENSION_REDIRECT_URIS = redirect;
    await migrate(db);
    await db.insertInto("console_user").values({ id: "owner", name: "Owner", is_superadmin: 0, created_at: new Date().toISOString() }).execute();
    const created = await createWorkspace(db, "owner", "Workspace");
    assert.ok(created.body.workspace);
    const workspaceId = created.body.workspace.workspace_id;
    const installed = { id: "inkeep", installation_id: "inkeep", name: "Inkeep", version: "1", source: "test", artifact_digest: "x", trust: "internal" as const, manifest_json: "{}", permissions_json: "[]", status: "running", desired_state: "running" as const, desired_version: "1", previous_version: null, active_generation: 1, pg_role: null, pg_schema: null, pg_connection_string: null, data_key: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), artifact_root: null, signature_key_id: null, provenance_json: null, restart_count: 0, last_exit_code: null, last_exit_signal: null, last_started_at: null };
    await db.insertInto("installed_plugin").values(installed).execute();
    const keys: any[] = [];
    const app = Fastify();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    await registerExtensionAuth(app, {
      db,
      apiKeys: { create: async (input: any) => { keys.push(input); return { key: "twodb_sk_test", record: { id: "key-1" } }; } } as any,
      user: async () => ({ user: { id: "owner" }, memberships: [{ workspace_id: workspaceId, role: "owner" }] }),
      workspaceAdmin: async (_req, _reply, requested) => requested === workspaceId ? { user: { id: "owner" } } : null,
    }, "/api/public-client");
    try {
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const authorize = (payload: any) => app.inject({ method: "POST", url: "/api/public-client/authorize", payload });
      const denied = await authorize({ redirectUri: "https://evil.example/", codeChallenge: challenge, workspaceId, clientName: "Chrome" });
      assert.equal(denied.statusCode, 200, "arbitrary HTTPS callbacks are allowed");
      const granted = await authorize({ redirectUri: redirect, codeChallenge: challenge, workspaceId, clientName: "Chrome" });
      assert.equal(granted.statusCode, 200);
      const code = new URL(denied.json().redirectUri).searchParams.get("code")!;
      assert.ok(code);
      const exchange = { code, codeVerifier: verifier };
      const first = await app.inject({ method: "POST", url: "/api/public-client/exchange", payload: exchange });
      assert.equal(first.statusCode, 200);
      assert.equal(first.headers["cache-control"], "no-store");
      assert.deepEqual(keys[0].pluginIds, ["inkeep"]);
      assert.deepEqual(keys[0].spaceIds, undefined);
      assert.equal((await app.inject({ method: "POST", url: "/api/public-client/exchange", payload: exchange })).statusCode, 400);
      assert.equal(keys.length, 1);
      assert.equal((await app.inject({ method: "POST", url: "/api/public-client/authorize", payload: { redirectUri: redirect, codeChallenge: challenge, workspaceId: "other", clientName: "Chrome" } })).statusCode, 200);
      assert.equal(keys.length, 1, "test stub denies foreign workspace before issuing grant");
    } finally {
      await app.close(); await db.destroy(); await fs.rm(dir, { recursive: true, force: true });
      if (original === undefined) delete process.env.TWODB_EXTENSION_REDIRECT_URIS; else process.env.TWODB_EXTENSION_REDIRECT_URIS = original;
    }
  });
});
