import assert from "node:assert/strict";
import { test } from "node:test";
import { hostHref, matchRoute, relativePath } from "./routes.js";

test("relativePath strips the base and query", () => {
  assert.equal(relativePath("/decode", "/decode/s/abc"), "/s/abc");
  assert.equal(relativePath("/decode", "/decode"), "/");
  assert.equal(relativePath("/decode", "/s/abc/?x=1"), "/s/abc");
  assert.equal(relativePath(undefined, undefined), "/");
});

test("matchRoute", () => {
  assert.deepEqual(matchRoute("/"), { name: "home" });
  assert.deepEqual(matchRoute("/s/01abc"), { name: "session", sessionId: "01abc" });
  assert.deepEqual(matchRoute("/agents/a1"), { name: "agent", agentId: "a1" });
  assert.deepEqual(matchRoute("/skills/s1"), { name: "skill", skillId: "s1" });
  assert.deepEqual(matchRoute("/mcp/m1"), { name: "mcp", mcpId: "m1" });
  assert.deepEqual(matchRoute("/nope/1/2"), { name: "unknown" });
});

test("hostHref prefixes the base once", () => {
  assert.equal(hostHref("/decode", "/s/x"), "/decode/s/x");
  assert.equal(hostHref("/decode", "/decode/s/x"), "/decode/s/x");
  assert.equal(hostHref("/decode", "/"), "/decode");
});
