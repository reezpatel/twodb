import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import { preinstallMissing, upgradeInstalled, canonicalSource } from "../src/installer/preinstall.js";
import { AlreadyInstalledError } from "../src/installer/service.js";

const open = async () => {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-preinstall-`);
  const db = createSqliteDb<any>({ file: `${dir}/console.sqlite` });
  await migrate(db);
  const add = (id: string, source: string) =>
    db
      .insertInto("installed_plugin")
      .values({
        id,
        installation_id: id,
        name: id,
        version: "1.0.0",
        source,
        artifact_digest: "d",
        trust: "internal",
        manifest_json: "{}",
        permissions_json: "{}",
        status: "active",
        desired_state: "running",
        desired_version: "1.0.0",
        previous_version: null,
        active_generation: 1,
        pg_role: null,
        pg_schema: null,
        pg_connection_string: null,
        data_key: null,
        created_at: "now",
        updated_at: "now",
        artifact_root: null,
        signature_key_id: null,
        provenance_json: null,
        restart_count: 0,
        last_exit_code: null,
        last_exit_signal: null,
        last_started_at: null,
      })
      .execute();
  return { db, add, close: async () => (await db.destroy(), fs.rm(dir, { recursive: true, force: true })) };
};
const result = (id: string, version = "1.1.0") => ({ plugin: { id, version } });

describe("boot-time plugin sync", () => {
  it("installs missing plugins immediately and defers the upgrade check for installed ones", async () => {
    const { db, add, close } = await open();
    const here = path.resolve("plugins/known");
    await add("known", here);
    const calls: string[] = [];
    const logs: string[] = [];
    const deferred = await preinstallMissing(
      db,
      ["plugins/known", "plugins/fresh", "npm:@scope/remote@latest"],
      async (source) => (calls.push(source), result(path.basename(source))),
      (line) => logs.push(line),
    );
    assert.deepEqual(calls, ["plugins/fresh", "npm:@scope/remote@latest"], "only the uninstalled sources are installed during boot");
    assert.deepEqual(deferred, ["plugins/known"], "the installed one is returned for the post-listen upgrade check");
    assert.equal(logs.length, 4);
    assert.equal(canonicalSource("npm:x@latest"), "npm:x@latest");
    assert.equal(canonicalSource("a/b"), path.resolve("a/b"));
    await db.updateTable("installed_plugin").set({ status: "stopped", desired_state: "stopped" }).where("id", "=", "known").execute();
    await preinstallMissing(db, ["plugins/known"], async (source) => (calls.push(source), result("known")));
    assert.equal(calls.length, 2, "boot does not fetch or activate a deliberately stopped configured plugin");
    await db.updateTable("installed_plugin").set({ status: "uninstalled", desired_state: "stopped" }).where("id", "=", "known").execute();
    await preinstallMissing(db, ["plugins/known"], async (source) => (calls.push(source), result("known")));
    assert.equal(calls.length, 2, "boot does not reinstall a deliberately removed configured plugin");
    await close();
  });

  it("logs missing preinstalls and continues instead of crashing console startup", async () => {
    const { db, close } = await open();
    const calls: string[] = [];
    const logs: string[] = [];
    await preinstallMissing(
      db,
      ["npm:@twodb/plugin-missing@latest", "npm:@twodb/plugin-available@latest"],
      async (source) => {
        calls.push(source);
        if (source.includes("missing")) throw new Error("npm metadata request failed with HTTP 404");
        return result("available", "1.0.2");
      },
      (line) => logs.push(line),
    );
    assert.deepEqual(calls, ["npm:@twodb/plugin-missing@latest", "npm:@twodb/plugin-available@latest"]);
    assert.equal(logs.length, 4);
    assert.match(logs[0], /preinstalling.*missing/);
    assert.match(logs[1], /preinstall.*failed; continuing without it.*404/);
    assert.match(logs[2], /preinstalling.*available/);
    assert.match(logs[3], /preinstalled available@1.0.2/);
    await close();
  });

  it("upgrades a changed build, ignores an identical one, and survives a failing upgrade", async () => {
    const logs: string[] = [];
    const outcomes: Record<string, () => Promise<ReturnType<typeof result>>> = {
      changed: async () => result("changed", "2.0.0"),
      same: async () => Promise.reject(new AlreadyInstalledError()),
      broken: async () => Promise.reject(new Error("worker failed readiness")),
      after: async () => result("after", "1.0.1"),
    };
    await upgradeInstalled(
      ["changed", "same", "broken", "after"],
      (source) => outcomes[source]!(),
      (line) => logs.push(line),
    );
    assert.deepEqual(
      logs.map((line) => line.replace(/^\[console\] /, "")),
      ["upgraded changed to 2.0.0", "upgrade of broken failed; the running release was kept: worker failed readiness", "upgraded after to 1.0.1"],
      "identical build is silent; a failure is logged and does not stop later plugins",
    );
  });
});
