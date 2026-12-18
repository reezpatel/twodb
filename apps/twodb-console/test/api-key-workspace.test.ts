import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDb } from "../src/db/schema.js";
import { createWorkspace } from "../src/identity/workspaces.js";
import { ApiKeyService } from "../src/gateway/api-keys.js";
import { registerApiKeyWorkspace } from "../src/gateway/api-key-workspace.js";

describe("API-key workspace discovery", () => {
  it("derives exactly one workspace from the presented key, without a workspace ID", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-api-key-workspace-"));
    const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "console.sqlite") });
    await migrate(db);
    await db.insertInto("console_user").values({ id: "owner", name: "Owner", is_superadmin: 0, created_at: new Date().toISOString() }).execute();
    const first = await createWorkspace(db, "owner", "First workspace");
    const second = await createWorkspace(db, "owner", "Second workspace");
    const firstId = first.body.workspace!.workspace_id;
    const secondId = second.body.workspace!.workspace_id;
    const apiKeys = new ApiKeyService(db);
    const key = await apiKeys.create({ workspaceId: secondId, name: "Inkeep browser", createdBy: "owner", pluginIds: [], spaceIds: [] });
    const app = Fastify();
    await registerApiKeyWorkspace(app, { db, apiKeys });
    try {
      const response = await app.inject({ method: "GET", url: "/api/api-key/workspace", headers: { authorization: `Bearer ${key.key}` } });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.deepEqual(response.json().workspace, { id: secondId, name: "Second workspace" });
      assert.notEqual(response.json().workspace.id, firstId);
      assert.equal(JSON.stringify(response.json()).includes(key.key), false);
      assert.equal((await app.inject({ method: "GET", url: "/api/api-key/workspace" })).statusCode, 401);
      assert.equal((await app.inject({ method: "GET", url: `/api/api-key/workspace?workspaceId=${firstId}`, headers: { cookie: "better-auth.session_token=fake", authorization: `Bearer ${key.key}` } })).json().workspace.id, secondId, "query and cookies cannot override the key scope");
      assert.equal((await app.inject({ method: "GET", url: "/api/api-key/workspace", headers: { "x-api-key": "twodb_sk_unknown" } })).statusCode, 401);
      await apiKeys.revoke(secondId, key.record.id);
      assert.equal((await app.inject({ method: "GET", url: "/api/api-key/workspace", headers: { authorization: `Bearer ${key.key}` } })).statusCode, 401);
    } finally {
      await app.close();
      await db.destroy();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

