import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { createWorkspace, listUserWorkspaces } from "../src/identity/workspaces.js";

async function withDb(run: (db: ConsoleDatabase, file: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-workspaces-test-"));
  const file = path.join(dir, "console.sqlite");
  const db = createSqliteDb<ConsoleDb>({ file });
  try {
    await migrate(db);
    await run(db, file);
  } finally {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function addUser(db: ConsoleDatabase, userId: string) {
  await db.insertInto("console_user").values({ id: userId, name: userId, is_superadmin: 0, created_at: new Date().toISOString() }).execute();
}

describe("console workspaces", () => {
  it("creates a named workspace, owner membership, and default Space", async () => {
    await withDb(async (db) => {
      const userId = "workspace-owner";
      await addUser(db, userId);
      const created = await createWorkspace(db, userId, "  Research  ");
      assert.equal(created.status, 201);
      assert.equal(created.body.workspace.name, "Research");
      assert.deepEqual(await listUserWorkspaces(db, userId), [created.body.workspace]);
      const space = await db.selectFrom("space").selectAll().where("workspace_id", "=", created.body.workspace.workspace_id).executeTakeFirstOrThrow();
      assert.equal(space.name, "default");
    });
  });

  it("validates names and prevents duplicate names for the same user", async () => {
    await withDb(async (db) => {
      await addUser(db, "owner");
      await addUser(db, "another-user");
      assert.equal((await createWorkspace(db, "owner", "")).status, 400);
      assert.equal((await createWorkspace(db, "owner", "x".repeat(81))).status, 400);
      assert.equal((await createWorkspace(db, "owner", "Team")).status, 201);
      assert.equal((await createWorkspace(db, "owner", " Team ")).status, 409);
      assert.equal((await createWorkspace(db, "another-user", "Team")).status, 201);
      assert.equal((await db.selectFrom("workspace").select("id").execute()).length, 2);
    });
  });

  it("renames only the legacy bootstrap workspace to Default", async () => {
    await withDb(async (db) => {
      await db.insertInto("workspace").values({ id: "legacy-workspace", name: "Personal", created_at: new Date().toISOString() }).execute();
      await db.updateTable("workspace").set({ name: "Personal" }).execute();
      await migrate(db);
      const workspaces = await db.selectFrom("workspace").select("name").execute();
      assert.deepEqual(workspaces, [{ name: "Default" }]);
    });
  });
});
