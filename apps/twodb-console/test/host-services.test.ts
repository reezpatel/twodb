import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InvocationSigner, requestContext } from "../src/security/invocation.js";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import { PreferenceStore } from "../src/preferences/store.js";
import { Effect } from "effect";
import { PluginManifest } from "@twodb/plugin-protocol";
import * as fs from "node:fs/promises";
import * as os from "node:os";

const manifest = new PluginManifest({
  manifestVersion: 1,
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  trust: "internal",
  protocol: { major: 1, entry: "./dist/server.js" },
  resources: { database: false, objectStorage: false, filesystem: "none", databaseSchemaVersion: 0, rollbackCompatibleWith: 0 },
  permissions: { mode: "allow-all-internal", requests: [], publishes: [], subscribes: [] },
  delegations: [],
});

describe("console invocation and preferences", () => {
  it("signs context and rejects tampering", async () => {
    const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-console-test-`);
    const db = createSqliteDb<any>({ file: `${dir}/console.sqlite` });
    await migrate(db);
    const signer = new InvocationSigner(db, "test-only-secret");
    const original = signer.issue(requestContext({ userId: "user-1", workspaceId: "workspace-1" }));
    assert.equal(signer.verify(original, "host").actor.workspaceId, "workspace-1");
    assert.throws(() => signer.verify({ ...original, actor: { ...original.actor, workspaceId: "workspace-2" } }, "host"));
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("re-signs a host actor with a bound plugin caller without invalidating the invocation", async () => {
    const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-console-test-`);
    const db = createSqliteDb<any>({ file: `${dir}/console.sqlite` });
    await migrate(db);
    const signer = new InvocationSigner(db, "test-only-secret");
    const original = signer.issue(requestContext({ userId: "user-1", workspaceId: "workspace-1", callerPluginId: null }));
    const rebound = signer.issue({ ...original, caller: { kind: "plugin", pluginId: "demo" } });
    assert.equal(signer.verify(rebound, "demo").caller.pluginId, "demo");
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("persists workspace preferences with revisions and writer attribution", async () => {
    const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-console-test-`);
    const db = createSqliteDb<any>({ file: `${dir}/console.sqlite` });
    await migrate(db);
    const signer = new InvocationSigner(db, "test-only-secret");
    const invocation = signer.issue(requestContext({ userId: "user-1", workspaceId: "workspace-1", callerPluginId: "demo" }));
    const store = new PreferenceStore(db);
    const first = await Effect.runPromise(store.set(invocation, manifest, "workspace", "appearance.accent", "green", null));
    assert.equal(first.revision, 1);
    const second = await Effect.runPromise(store.set(invocation, manifest, "workspace", "appearance.accent", "blue", 1));
    assert.equal(second.revision, 2);
    const result = await Effect.runPromise(store.get(invocation, manifest, "workspace", "appearance.accent"));
    assert.equal(result.preference?.value, "blue");
    await assert.rejects(
      Effect.runPromise(store.set(invocation, manifest, "workspace", "appearance.accent", "red", 1)),
      (error: unknown) => String(error).includes("preference_revision_conflict") || String(error).includes("revision"),
    );
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });
});
