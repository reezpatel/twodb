import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Schema } from "effect";
import { canUseCapability, PluginManifest, SpaceFilter } from "./index.js";

const decode = Schema.decodeUnknownSync(PluginManifest);
const base = {
  manifestVersion: 1,
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  trust: "internal",
  protocol: { major: 1, entry: "./main.js" },
  resources: { database: true, objectStorage: true, filesystem: "private" },
  permissions: { mode: "declared", requests: ["notifications.send"], publishes: [], subscribes: [] },
  delegations: [],
} as const;

describe("plugin manifest policy", () => {
  it("grants declared capabilities only", () => {
    const m = decode(base);
    assert.equal(canUseCapability(m, "notifications.send"), true);
    assert.equal(canUseCapability(m, "storage.write"), false);
  });
  it("supports broad internal mode without admin impersonation", () => {
    const m = decode({ ...base, permissions: { ...base.permissions, mode: "allow-all-internal" } });
    assert.equal(canUseCapability(m, "storage.write"), true);
    assert.equal(canUseCapability(m, "admin.plugins.install"), false);
  });
  it("does not grant allow-all to an external plugin", () => {
    const m = decode({ ...base, trust: "external", permissions: { ...base.permissions, mode: "allow-all-internal" } });
    assert.equal(canUseCapability(m, "storage.write"), false);
  });
  it("accepts documented RPC methods and defaults older manifests to an empty catalog", () => {
    const rpc = [
      { method: "notes.list", description: "List notes in the selected Spaces.", example: {} },
      { method: "notes.create", description: "Create a note.", example: { title: "Hello" } },
    ];
    assert.deepEqual(
      decode({ ...base, rpc }).rpc.map(({ admin: _admin, ...entry }) => entry),
      rpc,
    );
    assert.deepEqual(decode(base).rpc, []);
  });
  it("documents superadmin-only RPCs without treating documentation as a capability grant", () => {
    const manifest = decode({ ...base, rpc: [{ method: "settings.update", description: "Change installation policy.", admin: "superadmin" }] });
    assert.equal(manifest.rpc[0]?.admin, "superadmin");
    assert.equal(decode(base).rpc[0]?.admin, undefined);
  });
  it("rejects incomplete RPC documentation", () => {
    assert.throws(() => decode({ ...base, rpc: [{ method: "notes.list" }] }));
  });
  it("declares typed HTTP queries without coercing undeclared parameters", () => {
    const manifest = decode({ ...base, http: { routes: [{ method: "GET", path: "/sync", rpc: "sync.list", query: { since: "number", cursor: "string" } }] } });
    assert.deepEqual(manifest.http?.routes[0]?.query, { since: "number", cursor: "string" });
    assert.throws(() => decode({ ...base, http: { routes: [{ method: "GET", path: "/sync", query: { since: "boolean" } }] } }));
  });
  it("rejects traversal-shaped plugin ids", () => assert.throws(() => decode({ ...base, id: "../console" })));
  it("treats the public host claim as an opt-in request with a description", () => {
    assert.equal(decode(base).publicHost, undefined, "a plugin without the claim never receives public traffic");
    const claimed = decode({ ...base, publicHost: { mode: "catch-all", description: "Serves published sites." } });
    assert.equal(claimed.publicHost?.mode, "catch-all");
    assert.equal(claimed.publicHost?.description, "Serves published sites.");
    assert.equal(decode({ ...base, publicHost: { mode: "catch-all" } }).publicHost?.description, "");
    assert.throws(() => decode({ ...base, publicHost: { mode: "everything" } }), "only the catch-all mode exists");
  });
});

describe("SpaceFilter", () => {
  it("distinguishes all from an empty selection", () => {
    assert.equal(SpaceFilter.all.allows("unknown"), true);
    assert.equal(SpaceFilter.selected([]).allows("unknown"), false);
    assert.equal(SpaceFilter.selected(["space-1"]).allows("space-1"), true);
  });
});
