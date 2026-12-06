import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import Database from "better-sqlite3";
import { backupSqliteDb, createSqliteDb } from "./index.js";

describe("SQLite online backup", () => {
  it("backs up committed WAL content using better-sqlite3", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-sqlite-backup-"));
    const file = path.join(directory, "source.sqlite");
    const destination = path.join(directory, "backup.sqlite");
    const db = createSqliteDb<any>({ file });
    try {
      await db.schema
        .createTable("example")
        .addColumn("id", "text", (column) => column.primaryKey())
        .execute();
      await db.insertInto("example").values({ id: "persisted" }).execute();
      await backupSqliteDb(file, destination);
      const backup = new Database(destination, { readonly: true });
      assert.deepEqual(backup.prepare("select * from example").all(), [{ id: "persisted" }]);
      backup.close();
    } finally {
      await db.destroy();
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
