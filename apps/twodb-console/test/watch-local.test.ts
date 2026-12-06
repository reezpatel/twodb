import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import type { ConsoleDb } from "../src/db/schema.js";
import { migrate } from "../src/db/store.js";
import { LocalPluginWatcher } from "../src/installer/watch-local.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("local plugin source watcher", () => {
  it("debounces source events, builds once, and does not reload generated dist output", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-watch-local-"));
    const source = path.join(directory, "plugin");
    await fs.mkdir(source);
    const calls: Array<{ source: string; trust: string }> = [];
    const database = createSqliteDb<ConsoleDb>({ file: path.join(directory, "console.sqlite") });
    await migrate(database);
    await fs.writeFile(
      path.join(source, "package.json"),
      JSON.stringify({
        scripts: {
          build: `${JSON.stringify(process.execPath)} -e "const fs=require('node:fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/server.js','export {}');fs.appendFileSync('build-events.log','start\\n');fs.writeFileSync('build-started.log','');const wait=setInterval(()=>{if(fs.existsSync('build-release.log')){clearInterval(wait);fs.appendFileSync('build-events.log','end\\n');process.exit(0)}},10)"`,
        },
      }),
    );
    await fs.writeFile(path.join(source, "plugin.json"), "{}");
    await fs.writeFile(path.join(source, "source.ts"), "export const version = 1;\n");
    const manifest = { manifestVersion: 1, id: "watched", name: "Watched", version: "1.0.0", trust: "internal" };
    await database
      .insertInto("installed_plugin")
      .values({
        id: "watched",
        installation_id: "watched",
        name: "Watched",
        version: "1.0.0",
        source,
        artifact_digest: "digest",
        trust: "internal",
        manifest_json: JSON.stringify(manifest),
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
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        artifact_root: null,
        signature_key_id: null,
        provenance_json: null,
        restart_count: 0,
        last_exit_code: null,
        last_exit_signal: null,
        last_started_at: null,
      })
      .execute();
    const processes = {
      install: async (source: string, trust: "internal" | "external") => {
        calls.push({ source, trust });
        return { plugin: { id: "watched", version: "1.0.0" }, generation: calls.length + 1, digest: "new", signatureKeyId: null };
      },
    };
    const logs: string[] = [];
    const watcher = new LocalPluginWatcher(database, processes as any, { debounceMs: 60, quietMs: 60 }, (line) => logs.push(line));
    try {
      await watcher.start();
      await delay(80);
      await fs.writeFile(path.join(source, "source.ts"), "export const version = 2;\n");
      await delay(20);
      await fs.writeFile(path.join(source, "source.ts"), "export const version = 3;\n");
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await fs.stat(path.join(source, "build-started.log")).catch(() => null)) break;
        await delay(20);
      }
      assert.ok(await fs.stat(path.join(source, "build-started.log")), "build started");
      await fs.writeFile(path.join(source, "source.ts"), "export const version = 4;\n");
      await delay(200);
      await fs.writeFile(path.join(source, "build-release.log"), "");
      await delay(1000);
      const events = (await fs.readFile(path.join(source, "build-events.log"), "utf8")).trim().split("\n");
      assert.ok(events.length === 2 || events.length === 4, `one build or a complete follow-up: ${logs.join("\n")}`);
      assert.deepEqual(events, Array.from({ length: events.length / 2 }, () => ["start", "end"]).flat(), "builds never overlap");
      assert.ok(calls.length >= 1 && calls.length <= 2, `coalesced reload(s): ${logs.join("\n")}`);
      assert.deepEqual(calls[0], { source, trust: "internal" });
      assert.ok(await fs.stat(path.join(source, "dist/server.js")), "build ran before reinstall");
      await delay(500);
      const callsAfterBuild = calls.length;
      assert.ok(callsAfterBuild <= 2, "generated dist output does not loop reloads");
      await fs.writeFile(path.join(source, "node_modules.tmp"), "ignored");
      await delay(400);
      assert.equal(calls.length, callsAfterBuild, "temporary files are ignored");
    } finally {
      await watcher.close();
      await database.destroy();
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
