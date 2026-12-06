import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { createSpace, deleteSpace, listSpaces, renameSpace } from "../src/identity/spaces.js";

async function withDb(run: (db: ConsoleDatabase) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-spaces-test-"));
  const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "console.sqlite") });
  try {
    await migrate(db);
    await run(db);
  } finally {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const workspace = async (db: ConsoleDatabase, id: string, name = id) => {
  const now = new Date().toISOString();
  await db.insertInto("workspace").values({ id, name, created_at: now }).execute();
  await db.insertInto("space").values({ id: `${id}-default`, workspace_id: id, name: "default", created_at: now }).execute();
};

describe("console Spaces", () => {
  it("creates, renames and deletes Spaces while protecting the default one", async () => {
    await withDb(async (db) => {
      await workspace(db, "ws");
      const created = await createSpace(db, "ws", "  Research  ");
      assert.equal(created.status, 201);
      if (created.status !== 201) return;
      assert.equal(created.body.space.name, "Research");
      const researchId = created.body.space.id;
      assert.equal((await createSpace(db, "ws", "Research")).status, 409);
      assert.equal((await createSpace(db, "ws", " Research ")).status, 409, "names are compared after trimming");
      const lower = await createSpace(db, "ws", " research ");
      assert.equal(lower.status, 201, "names are case-sensitive");
      assert.equal((await db.selectFrom("space").where("workspace_id", "=", "ws").select("name").execute()).length, 3);
      assert.equal((await deleteSpace(db, "ws", lower.body.space.id)).status, 200);
      assert.equal((await createSpace(db, "ws", "")).status, 400);
      assert.equal((await createSpace(db, "ws", "x".repeat(61))).status, 400);
      assert.equal((await createSpace(db, "ws", "bad\u0000name")).status, 400);

      const renamed = await renameSpace(db, "ws", researchId, "Lab");
      assert.equal(renamed.status, 200);
      assert.equal(renamed.body.space.name, "Lab");
      assert.equal((await renameSpace(db, "ws", researchId, "default")).status, 409);
      assert.equal((await renameSpace(db, "ws", "ws-default", "nope")).status, 409);
      assert.equal((await renameSpace(db, "ws", "missing", "x")).status, 404);
      assert.equal((await renameSpace(db, "other", researchId, "x")).status, 404, "cannot reach a Space from another workspace");

      assert.equal((await deleteSpace(db, "ws", "ws-default")).status, 409);
      assert.equal((await deleteSpace(db, "ws", researchId)).status, 200);
      assert.equal((await deleteSpace(db, "ws", researchId)).status, 404);
      assert.equal((await db.selectFrom("space").select("id").where("workspace_id", "=", "ws").execute()).length, 1);
    });
  });

  it("counts live API keys that reference each Space and the plugins they can reach", async () => {
    await withDb(async (db) => {
      await workspace(db, "ws");
      const mustCreate = async (name: string) => {
        const result = await createSpace(db, "ws", name);
        assert.equal(result.status, 201);
        if (result.status !== 201) throw new Error("unreachable");
        return result.body.space.id;
      };
      const research = await mustCreate("Research");
      const lab = await mustCreate("Lab");
      const key = (id: string, spaceIds: string[], pluginIds: string[], revoked = false) =>
        db
          .insertInto("api_key")
          .values({
            id,
            workspace_id: "ws",
            name: id,
            prefix: "twodb_sk",
            key_hash: `hash-${id}`,
            space_ids_json: JSON.stringify(spaceIds),
            plugin_ids_json: JSON.stringify(pluginIds),
            created_by: "u",
            created_at: new Date().toISOString(),
            last_used_at: null,
            expires_at: null,
            revoked_at: revoked ? new Date().toISOString() : null,
          })
          .execute();
      await key("k-all", [], [], false); // all Spaces → references none in particular
      await key("k-research", [research], [], false);
      await key("k-revoked", [research], ["demo"], true); // revoked → ignored
      await key("k-both", [research, lab], ["dispatch", "two-router"], false);
      const spaces = await listSpaces(db, "ws");
      assert.deepEqual(
        spaces.map((space) => [space.name, space.isDefault, space.apiKeyCount, space.pluginIds]),
        [
          ["default", true, 0, []],
          ["Lab", false, 1, ["dispatch", "two-router"]],
          ["Research", false, 2, ["dispatch", "two-router"]],
        ],
      );
    });
  });
});

