import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HostError, SpaceFilter } from "@twodb/plugin-protocol";
import { canUseCapability, PluginManifest } from "@twodb/plugin-protocol";
import { decode } from "effect/Schema";

describe("TwoPluginSDK policy", () => {
  it("distinguishes trusted broad internal access from admin powers", () => {
    const manifest = new PluginManifest({
      manifestVersion: 1,
      id: "demo",
      name: "Demo",
      version: "1.0.0",
      trust: "internal",
      protocol: { major: 1, entry: "./dist/server.js" },
      resources: { database: true, objectStorage: true, filesystem: "private", databaseSchemaVersion: 1, rollbackCompatibleWith: 1 },
      permissions: { mode: "allow-all-internal", requests: [], publishes: [], subscribes: [] },
      delegations: [],
    });
    assert.equal(canUseCapability(manifest, "storage.write"), true);
    assert.equal(canUseCapability(manifest, "admin.plugins.install"), false);
    assert.equal(SpaceFilter.all.allows("space-a"), true);
    assert.equal(SpaceFilter.selected([]).allows("space-a"), false);
    assert.ok(new HostError({ code: "permission_denied", message: "Denied", retryable: false }));
  });
});
