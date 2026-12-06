import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { matchesPluginPath } from "../src/runtime/websocket.js";

describe("plugin WebSocket path policy", () => {
  it("matches exact and segment wildcard declarations", () => {
    assert.equal(matchesPluginPath(["/runner-ws"], "/runner-ws"), true);
    assert.equal(matchesPluginPath(["/runner-ws"], "/runner-ws/extra"), false);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/dev/stream"), true);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/dev/other"), false);
    assert.equal(matchesPluginPath(["/microvms/*/stream"], "/microvms/a/b/stream"), false);
    assert.equal(matchesPluginPath(["/runners/*"], "/runners/divine/term"), true);
  });
});
