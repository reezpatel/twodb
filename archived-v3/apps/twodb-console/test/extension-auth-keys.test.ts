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
import { ApiKeyService } from "../src/gateway/api-keys.js";

describe("real extension key issuance", () => {
  it("issues a usable, revocable key with the exact consent-bound plugin scope", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-extension-key-"));
    const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "db.sqlite") });
    const original = process.env.TWODB_EXTENSION_REDIRECT_URIS;
    process.env.TWODB_EXTENSION_REDIRECT_URIS = "https://extension.chromiumapp.org/";
    await migrate(db);
    await db.insertInto("console_user").values({ id: "owner", name: "Owner", is_superadmin: 0, created_at: new Date().toISOString() }).execute();
    const created = await createWorkspace(db, "owner", "Workspace");
    assert.ok(created.body.workspace);
    const workspaceId = created.body.workspace.workspace_id;
    const timestamp = new Date().toISOString();
    // Metadata only: no installer, runtime, database role or live plugin is touched.
    await db.insertInto("installed_plugin").values({ id: "inkeep", installation_id: "inkeep", name: "Inkeep", version: "1", source: "test", artifact_digest: "x", trust: "internal", manifest_json: "{}", permissions_json: "[]", status: "running", desired_state: "running", desired_version: "1", previous_version: null, active_generation: 1, pg_role: null, pg_schema: null, pg_connection_string: null, data_key: null, created_at: timestamp, updated_at: timestamp, artifact_root: null, signature_key_id: null, provenance_json: null, restart_count: 0, last_exit_code: null, last_exit_signal: null, last_started_at: null }).execute();
    const inkeep = await db.selectFrom("installed_plugin").selectAll().where("id", "=", "inkeep").executeTakeFirstOrThrow();
    await db.insertInto("installed_plugin").values({ ...inkeep, id: "toolkit", installation_id: "toolkit", name: "Toolkit" }).execute();
    const apiKeys = new ApiKeyService(db);
    const app = Fastify();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    await registerExtensionAuth(app, { db, apiKeys, user: async () => ({ user: { id: "owner" }, memberships: [{ workspace_id: workspaceId, role: "owner" }] }), workspaceAdmin: async () => ({ user: { id: "owner" } }) });
    try {
      const verifier = randomBytes(32).toString("base64url");
      const granted = await app.inject({ method: "POST", url: "/api/extension-auth/authorize", payload: { redirectUri: "https://extension.chromiumapp.org/", codeChallenge: createHash("sha256").update(verifier).digest("base64url"), workspaceId, clientName: "Chrome", pluginIds: ["inkeep", "toolkit"] } });
      const code = new URL(granted.json().redirectUri).searchParams.get("code");
      const exchange = { code, codeVerifier: verifier };
      const response = await app.inject({ method: "POST", url: "/api/extension-auth/exchange", payload: exchange });
      assert.equal(response.statusCode, 200, response.body);
      const key = response.json().apiKey;
      const record = await apiKeys.authenticate(key);
      assert.deepEqual(record?.pluginIds, ["inkeep", "toolkit"]);
      assert.equal(record?.workspaceId, workspaceId);
      assert.ok(await apiKeys.revoke(workspaceId, record!.id));
      assert.equal(await apiKeys.authenticate(key), null);
      assert.equal((await app.inject({ method: "POST", url: "/api/extension-auth/exchange", payload: exchange })).statusCode, 400);
      const audit = await db.selectFrom("audit_event").selectAll().where("action", "=", "public_client.authorization.exchanged").execute();
      assert.equal(audit.length, 1);
      assert.ok(!audit[0]!.metadata_json.includes(key));
    } finally {
      await app.close(); await db.destroy(); await fs.rm(dir, { recursive: true, force: true });
      if (original === undefined) delete process.env.TWODB_EXTENSION_REDIRECT_URIS; else process.env.TWODB_EXTENSION_REDIRECT_URIS = original;
    }
  });
});
