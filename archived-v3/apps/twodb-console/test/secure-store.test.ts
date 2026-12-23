import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import { Effect } from "effect";
import { createSqliteDb } from "@twodb/core-data/db";
import { PluginManifest, matchHttpPath, matchesTopic, canPublishTopic, HttpRoute } from "@twodb/plugin-protocol";
import { migrate } from "../src/db/store.js";
import { Keyring } from "../src/keyring/keyring.js";
import { SecretStore } from "../src/keyring/secret-store.js";
import { ApiKeyService, presentedKey } from "../src/gateway/api-keys.js";
import { EventBus } from "../src/events/bus.js";
import { InvocationSigner, requestContext } from "../src/security/invocation.js";

const manifest = (
  id: string,
  extra: Partial<{ requests: string[]; publishes: string[]; subscribes: string[]; mode: "declared" | "allow-all-internal" }> = {},
) =>
  new PluginManifest({
    manifestVersion: 1,
    id,
    name: id,
    version: "1.0.0",
    trust: "internal",
    protocol: { major: 1, entry: "./dist/server.js" },
    resources: { database: false, objectStorage: false, filesystem: "none", databaseSchemaVersion: 0, rollbackCompatibleWith: 0 },
    permissions: { mode: extra.mode ?? "declared", requests: extra.requests ?? [], publishes: extra.publishes ?? [], subscribes: extra.subscribes ?? [] },
    delegations: [],
  });
const open = async () => {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-secure-`);
  const db = createSqliteDb<any>({ file: `${dir}/console.sqlite` });
  await migrate(db);
  return { db, close: async () => (await db.destroy(), fs.rm(dir, { recursive: true, force: true })) };
};

describe("keyring + secure store", () => {
  it("encrypts bound to scope, isolates plugins/workspaces, and requires the capability", async () => {
    const { db, close } = await open();
    const keyring = new Keyring(db, "secret-a");
    await keyring.init();
    const store = new SecretStore(db, keyring);
    const a = manifest("plugin-a", { requests: ["secrets.plugin", "secrets.workspace"] });
    const b = manifest("plugin-b", { requests: ["secrets.plugin", "secrets.workspace"] });
    const none = manifest("plugin-c");
    const inv = (workspaceId: string) => new InvocationSigner(db, "x").issue(requestContext({ userId: "u", workspaceId }));

    await Effect.runPromise(store.pluginSet("plugin-a", a, "k", "alpha"));
    assert.equal(await Effect.runPromise(store.pluginGet("plugin-a", a, "k")), "alpha");
    assert.equal(await Effect.runPromise(store.pluginGet("plugin-b", b, "k")), null, "another plugin cannot read it");
    await assert.rejects(Effect.runPromise(store.pluginGet("plugin-c", none, "k")), /secrets.plugin/);
    // at rest the value is not plaintext, and moving a ciphertext to another scope fails (AAD)
    const row = await db.selectFrom("plugin_secret").selectAll().executeTakeFirstOrThrow();
    assert.ok(!row.ciphertext.includes("alpha"));
    assert.throws(() => keyring.decrypt(row.ciphertext, "secret:plugin-b::k"));

    await Effect.runPromise(store.workspaceSet("plugin-a", a, inv("w1"), "tok", "w1-secret"));
    assert.equal(await Effect.runPromise(store.workspaceGet("plugin-a", a, inv("w1"), "tok")), "w1-secret");
    assert.equal(await Effect.runPromise(store.workspaceGet("plugin-a", a, inv("w2"), "tok")), null, "other workspace sees nothing");

    // ensure is stable: concurrent first calls agree on one value
    const values = await Promise.all(Array.from({ length: 6 }, () => Effect.runPromise(store.pluginEnsure("plugin-a", a, "gen", 32))));
    assert.equal(new Set(values).size, 1);
    assert.match(values[0]!, /^[0-9a-f]{64}$/);
    assert.equal(await Effect.runPromise(store.pluginDelete("plugin-a", a, "gen")), true);
    await close();
  });

  it("rotates keys without downtime: old data stays readable, reads lazily upgrade, rewrapAll finishes the job", async () => {
    const { db, close } = await open();
    const keyring = new Keyring(db, "secret-a");
    await keyring.init();
    const store = new SecretStore(db, keyring);
    const m = manifest("p", { requests: ["secrets.plugin"] });
    await Effect.runPromise(store.pluginSet("p", m, "one", "1"));
    await Effect.runPromise(store.pluginSet("p", m, "two", "2"));
    const sealed = await Effect.runPromise(store.encrypt("p", m, "hello", "ctx"));
    assert.equal(keyring.currentVersion, 1);

    assert.equal(await keyring.rotate(), 2);
    assert.equal(keyring.currentVersion, 2);
    assert.equal(await Effect.runPromise(store.pluginGet("p", m, "one")), "1", "readable under the retired key");
    assert.equal(
      (await db.selectFrom("plugin_secret").select("key_version").where("name", "=", "one").executeTakeFirstOrThrow()).key_version,
      2,
      "lazy upgrade on read",
    );
    assert.equal(await keyring.rewrapAll(), 1, "only the untouched secret still needed migrating");
    assert.deepEqual(await Effect.runPromise(store.decrypt("p", m, sealed, "ctx")), { plaintext: "hello", current: false });
    await assert.rejects(Effect.runPromise(store.decrypt("other", manifest("other", { requests: ["secrets.plugin"] }), sealed, "ctx")), /decrypt/);
    await assert.rejects(Effect.runPromise(store.decrypt("p", m, sealed, "other-ctx")), /decrypt/);

    // a restarted console (fresh Keyring, same secret) reads everything; a wrong secret cannot even load the keys
    const restarted = new Keyring(db, "secret-a");
    await restarted.init();
    assert.equal(restarted.currentVersion, 2);
    await assert.rejects(new Keyring(db, "wrong").init());
    await close();
  });

  it("re-keys the master secret: DEKs re-wrap and data is unchanged", async () => {
    const { db, close } = await open();
    const keyring = new Keyring(db, "old");
    await keyring.init();
    const store = new SecretStore(db, keyring);
    const m = manifest("p", { requests: ["secrets.plugin"] });
    await Effect.runPromise(store.pluginSet("p", m, "k", "v"));
    await Keyring.rewrapKeys(db, "old", "new");
    await assert.rejects(new Keyring(db, "old").init());
    const next = new Keyring(db, "new");
    await next.init();
    assert.equal(await Effect.runPromise(new SecretStore(db, next).pluginGet("p", m, "k")), "v");
    await close();
  });
});

describe("workspace API keys", () => {
  it("shows the secret once, stores only a hash, and enforces revoke/expiry/scope validation", async () => {
    const { db, close } = await open();
    const ws = "w1";
    await db.insertInto("workspace").values({ id: ws, name: "W", created_at: "now" }).execute();
    await db.insertInto("space").values({ id: "s1", workspace_id: ws, name: "s", created_at: "now" }).execute();
    await db.insertInto("workspace").values({ id: "w2", name: "W2", created_at: "now" }).execute();
    await db.insertInto("space").values({ id: "foreign", workspace_id: "w2", name: "s", created_at: "now" }).execute();
    const keys = new ApiKeyService(db);

    await assert.rejects(keys.create({ workspaceId: ws, name: "x", createdBy: "u", spaceIds: ["foreign"] }), /outside workspace/);
    await assert.rejects(keys.create({ workspaceId: ws, name: "x", createdBy: "u", pluginIds: ["nope"] }), /unknown plugin/);
    await assert.rejects(keys.create({ workspaceId: ws, name: "  ", createdBy: "u" }), /name/);

    const { key, record } = await keys.create({ workspaceId: ws, name: "cursor", createdBy: "u", spaceIds: ["s1"] });
    assert.match(key, /^twodb_sk_[A-Za-z0-9_-]{43}$/);
    const stored = JSON.stringify(await db.selectFrom("api_key").selectAll().execute());
    assert.ok(!stored.includes(key), "secret is never stored");
    assert.equal(JSON.stringify(await keys.list(ws)).includes(key), false);

    const auth = await keys.authenticate(key);
    assert.equal(auth?.workspaceId, ws);
    assert.deepEqual(auth?.spaceIds, ["s1"]);
    assert.equal(await keys.authenticate(key + "x"), null);
    assert.equal(await keys.authenticate("twodb_sk_" + "A".repeat(43)), null);
    assert.equal(await keys.authenticate(undefined), null);
    assert.equal(await keys.authenticate("garbage"), null);

    assert.equal(await keys.revoke("w2", record.id), false, "another workspace cannot revoke it");
    assert.equal(await keys.revoke(ws, record.id), true);
    assert.equal(await keys.authenticate(key), null, "revoked immediately");

    const expiring = await keys.create({ workspaceId: ws, name: "short", createdBy: "u", expiresInDays: 1 });
    await db
      .updateTable("api_key")
      .set({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .where("id", "=", expiring.record.id)
      .execute();
    assert.equal(await keys.authenticate(expiring.key), null, "expired");
    await close();
  });

  it("reads Bearer (OpenAI SDKs) and x-api-key", () => {
    assert.equal(presentedKey({ authorization: "Bearer twodb_sk_abc" }), "twodb_sk_abc");
    assert.equal(presentedKey({ "x-api-key": "twodb_sk_abc" }), "twodb_sk_abc");
    assert.equal(presentedKey({ authorization: "Basic xyz" }), undefined);
    assert.equal(presentedKey({}), undefined);
  });
});

describe("manifest http + events policy", () => {
  it("matches route patterns and validates declarations", () => {
    assert.equal(matchHttpPath("/v1/models", "/v1/models"), true);
    assert.equal(matchHttpPath("/v1/models", "/v1/models/x"), false);
    assert.equal(matchHttpPath("/files/*", "/files/a/b/c"), true);
    assert.equal(matchHttpPath("/runs/*/log", "/runs/7/log"), true);
    assert.equal(matchHttpPath("/runs/*/log", "/runs/7/out"), false);
    const ok = { method: "GET", path: "/v1/models", rpc: "models.openai" };
    assert.doesNotThrow(() => (HttpRoute as any).make?.(ok) ?? true);
  });
  it("topic matching and publish permission", () => {
    assert.equal(matchesTopic("two-router.*", "two-router.completion.recorded"), true);
    assert.equal(matchesTopic("two-router.completion.recorded", "two-router.completion.recorded"), true);
    assert.equal(matchesTopic("two-router.completion.recorded", "two-router.other"), false);
    assert.equal(canPublishTopic(manifest("p", { requests: ["events.publish"], publishes: ["p.x"] }), "p.x"), true);
    assert.equal(canPublishTopic(manifest("p", { requests: ["events.publish"], publishes: ["p.x"] }), "p.y"), false);
    assert.equal(canPublishTopic(manifest("p", { publishes: ["p.x"] }), "p.x"), false, "needs the capability too");
  });
});

describe("event bus", () => {
  it("multicasts to matching subscribers only, scoped to the publisher's workspace, never back to the publisher", async () => {
    const { db, close } = await open();
    const signer = new InvocationSigner(db, "bus-secret");
    const add = (m: PluginManifest, status = "active") =>
      db
        .insertInto("installed_plugin")
        .values({
          id: m.id,
          installation_id: m.id,
          name: m.id,
          version: "1.0.0",
          source: m.id,
          artifact_digest: "d",
          trust: "internal",
          manifest_json: JSON.stringify(m),
          permissions_json: "{}",
          status,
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
    const pub = manifest("pub", { requests: ["events.publish"], publishes: ["pub.thing.done"], subscribes: ["pub.*"] });
    await add(pub);
    await add(manifest("exact", { subscribes: ["pub.thing.done"] }));
    await add(manifest("wild", { subscribes: ["pub.*"] }));
    await add(manifest("other", { subscribes: ["unrelated.topic"] }));
    await add(manifest("stopped", { subscribes: ["pub.*"] }), "stopped");
    const delivered: Array<{ to: string; method: string; payload: any; workspace: string; actor: string }> = [];
    const bus = new EventBus(db, signer, (pluginId, invocation, method, payload) =>
      Effect.sync(() => void delivered.push({ to: pluginId, method, payload, workspace: invocation.actor.workspaceId, actor: invocation.actor.kind })),
    );
    const publisher = signer.issue(requestContext({ userId: "u", workspaceId: "ws-9", callerPluginId: "pub" }));

    const result = await Effect.runPromise(bus.publish(publisher, pub, "pub.thing.done", { n: 1 }));
    assert.equal(result.subscribers, 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(delivered.map((d) => d.to).sort(), ["exact", "wild"]);
    for (const d of delivered) {
      assert.equal(d.method, "events.receive");
      assert.equal(d.workspace, "ws-9");
      assert.equal(d.actor, "system");
      assert.equal(d.payload.sourcePluginId, "pub");
      assert.deepEqual(d.payload.payload, { n: 1 });
    }
    await assert.rejects(Effect.runPromise(bus.publish(publisher, pub, "pub.undeclared", {})), /Not allowed/);
    await assert.rejects(Effect.runPromise(bus.publish(publisher, pub, "Bad Topic", {})), /Invalid event topic/);
    await assert.rejects(Effect.runPromise(bus.publish(publisher, pub, "pub.thing.done", { big: "x".repeat(70_000) })), /64 KiB/);
    await close();
  });
});
