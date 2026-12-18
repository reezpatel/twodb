import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Schema } from "effect";
import { createSqliteDb } from "@twodb/core-data/db";
import { HostError, PluginInvocation, PluginManifest, SpaceFilter, WorkspaceActor } from "@twodb/plugin-protocol";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { authorizeDelegation } from "../src/security/delegation.js";

const root = path.resolve(import.meta.dirname, "../../..");
const firstParty = new Set((await fs.readFile(path.join(root, "tools/release-plugins.txt"), "utf8")).trim().split(/\r?\n/));

async function manifest(id: string, trust: "internal" | "external" = "internal") {
  const source = firstParty.has(id) ? id : "decode";
  return Schema.decodeUnknownSync(PluginManifest)({
    ...JSON.parse(await fs.readFile(path.join(root, "plugins", source, "plugin.json"), "utf8")),
    id,
    trust,
  });
}

async function install(db: ConsoleDatabase, plugin: PluginManifest) {
  await db
    .insertInto("installed_plugin")
    .values({
      id: plugin.id,
      installation_id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      source: `test:${plugin.id}`,
      artifact_digest: "test",
      trust: plugin.trust,
      manifest_json: JSON.stringify(plugin),
      permissions_json: JSON.stringify(plugin.permissions),
      status: "active",
      desired_state: "running",
      desired_version: plugin.version,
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
}

function invocation(source: string) {
  return new PluginInvocation({
    invocationId: "invocation",
    caller: { kind: "plugin", pluginId: source },
    actor: new WorkspaceActor({ kind: "user", userId: "user", workspaceId: "workspace", spaceFilter: SpaceFilter.all, authzVersion: "v1" }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 30_000).toISOString(),
    traceId: "trace",
    targetPluginId: "dispatch",
    proof: "policy-test-only",
  });
}

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-delegation-`);
  const db = createSqliteDb<ConsoleDb>({ file: `${dir}/console.sqlite` });
  await migrate(db);
  t.after(async () => {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return db;
}

const denied = (code: string) => (error: unknown) => error instanceof HostError && error.code === code;

describe("first-party delegated bridge policy", () => {
  it("allows the default Decode to Dispatch runner lookup without a workspace grant", async (t) => {
    const db = await fixture(t);
    const decode = await manifest("decode");
    const dispatch = await manifest("dispatch");
    await install(db, decode);
    await install(db, dispatch);

    const target = await authorizeDelegation(db, invocation("decode"), decode, "dispatch", "runners.list");
    assert.equal(target.id, "dispatch");
    assert.equal(
      await db
        .selectFrom("delegated_grant")
        .selectAll()
        .execute()
        .then((rows) => rows.length),
      0,
    );
  });

  it("accepts camelCase method segments (kinetic → decode headlessRuns.create) and still rejects malformed names", async (t) => {
    const db = await fixture(t);
    const kinetic = await manifest("kinetic");
    const decode = await manifest("decode");
    await install(db, kinetic);
    await install(db, decode);

    const target = await authorizeDelegation(db, invocation("kinetic"), kinetic, "decode", "headlessRuns.create");
    assert.equal(target.id, "decode");
    for (const bad of ["HeadlessRuns.create", "headlessRuns", "headless-runs.create", "headlessRuns.1create", "headlessRuns.create;drop"])
      await assert.rejects(authorizeDelegation(db, invocation("kinetic"), kinetic, "decode", bad), denied("invalid_delegation"), bad);
  });

  it("keeps manifest declarations and capabilities mandatory for default plugins", async (t) => {
    const db = await fixture(t);
    const decode = await manifest("decode");
    const demo = await manifest("demo");
    const dispatch = await manifest("dispatch");
    await install(db, decode);
    await install(db, demo);
    await install(db, dispatch);

    await assert.rejects(authorizeDelegation(db, invocation("demo"), demo, "dispatch", "runners.list"), denied("delegation_not_declared"));
    const dispatchOnly = await manifest("dispatch");
    await assert.rejects(authorizeDelegation(db, invocation("dispatch"), dispatchOnly, "decode", "agents.list"), denied("bridge_forbidden"));
  });

  it("still requires workspace approval for a custom internal plugin, and accepts its explicit grant", async (t) => {
    const db = await fixture(t);
    const custom = await manifest("custom");
    const dispatch = await manifest("dispatch");
    await install(db, custom);
    await install(db, dispatch);

    await assert.rejects(authorizeDelegation(db, invocation("custom"), custom, "dispatch", "runners.list"), denied("delegation_not_approved"));
    await db.insertInto("workspace").values({ id: "workspace", name: "Test", created_at: "now" }).execute();
    await db
      .insertInto("delegated_grant")
      .values({
        id: "grant",
        workspace_id: "workspace",
        source_plugin_id: "custom",
        target_plugin_id: "dispatch",
        method: "runners.list",
        on_behalf_of_user: 0,
        created_by: "admin",
        created_at: "now",
        revoked_at: null,
      })
      .execute();
    assert.equal((await authorizeDelegation(db, invocation("custom"), custom, "dispatch", "runners.list")).id, "dispatch");

    await db.updateTable("delegated_grant").set({ revoked_at: "now" }).where("id", "=", "grant").execute();
    await assert.rejects(authorizeDelegation(db, invocation("custom"), custom, "dispatch", "runners.list"), denied("delegation_not_approved"));
  });

  it("does not let a known plugin ID override an explicit external trust level", async (t) => {
    const db = await fixture(t);
    const decode = await manifest("decode", "external");
    const dispatch = await manifest("dispatch");
    await install(db, decode);
    await install(db, dispatch);
    await assert.rejects(authorizeDelegation(db, invocation("decode"), decode, "dispatch", "runners.list"), denied("delegation_not_approved"));
  });

  it("requires both sides of a first-party connection to be trusted internal", async (t) => {
    const db = await fixture(t);
    const decode = await manifest("decode");
    const dispatch = await manifest("dispatch", "external");
    await install(db, decode);
    await install(db, dispatch);
    await assert.rejects(authorizeDelegation(db, invocation("decode"), decode, "dispatch", "runners.list"), denied("delegation_not_approved"));
  });
});
