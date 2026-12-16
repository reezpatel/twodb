import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { PublicHostTakenError, publicHostHolder, releasePublicHostClaim, resolvePublicHostClaim } from "../src/gateway/public-host.js";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-public-host-`);
  const db = createSqliteDb<ConsoleDb>({ file: `${dir}/console.sqlite` });
  await migrate(db);
  t.after(async () => {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return db as ConsoleDatabase;
}

async function plugin(db: ConsoleDatabase, id: string, publicHost: boolean, name = id) {
  await db
    .insertInto("installed_plugin")
    .values({
      id,
      installation_id: id,
      name,
      version: "1.0.0",
      source: `test:${id}`,
      artifact_digest: "test",
      trust: "internal",
      manifest_json: JSON.stringify({
        manifestVersion: 1,
        id,
        name,
        version: "1.0.0",
        trust: "internal",
        protocol: { major: 1, entry: "./dist/server.js" },
        resources: { database: true, objectStorage: true, filesystem: "private" },
        permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
        delegations: [],
        ...(publicHost ? { publicHost: { mode: "catch-all", description: `${name} serves sites.` } } : {}),
      }),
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
      public_host: publicHost ? 1 : 0,
    })
    .execute();
}

describe("public host claim", () => {
  it("grants the catch-all to a plugin that asks for it", async (t) => {
    const db = await fixture(t);
    assert.equal(await resolvePublicHostClaim(db, "publish", true), true);
    await plugin(db, "publish", true, "Publish");
    assert.equal(await resolvePublicHostClaim(db, "publish", true), true, "a holder keeps its own claim across upgrades");
  });

  it("refuses a second claimant and names the holder", async (t) => {
    const db = await fixture(t);
    await plugin(db, "publish", true, "Publish");
    const error = await resolvePublicHostClaim(db, "other", true).catch((e) => e);
    assert.ok(error instanceof PublicHostTakenError);
    assert.equal(error.holder.id, "publish");
    assert.match(error.message, /Publish/);
  });

  it("releases the claim when the plugin stops asking, so another can take it", async (t) => {
    const db = await fixture(t);
    await plugin(db, "publish", true, "Publish");
    // An upgrade whose manifest drops `publicHost` gives the claim up.
    assert.equal(await resolvePublicHostClaim(db, "publish", false), false);
    await db.updateTable("installed_plugin").set({ public_host: 0 }).where("id", "=", "publish").execute();
    assert.equal(await resolvePublicHostClaim(db, "other", true), true);
  });

  it("releases the claim when its holder is removed", async (t) => {
    const db = await fixture(t);
    await plugin(db, "publish", true, "Publish");
    await releasePublicHostClaim(db, "publish");
    assert.equal(await publicHostHolder(db), null);
    assert.equal(await resolvePublicHostClaim(db, "other", true), true);
    await plugin(db, "second", true, "Second");
    await db.updateTable("installed_plugin").set({ status: "uninstalled" }).where("id", "=", "second").execute();
    assert.equal(await publicHostHolder(db), null, "an uninstalled holder is never advertised");
  });

  it("reports the holder, including its declared description", async (t) => {
    const db = await fixture(t);
    await plugin(db, "publish", true, "Publish");
    const holder = await publicHostHolder(db);
    assert.equal(holder?.id, "publish");
    assert.equal(holder?.name, "Publish");
    assert.equal(holder?.description, "Publish serves sites.");
  });

  it("keeps the claim unique at the database level", async (t) => {
    const db = await fixture(t);
    await plugin(db, "publish", true, "Publish");
    await assert.rejects(() => plugin(db, "second", true, "Second"), /UNIQUE|unique/);
  });
});
