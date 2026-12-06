import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { connectionPath, parseRouterRoute } from "./RouterApp.js";
import { joinBasePath, normalizeBasePath } from "./lib/router-context.js";

describe("Two Router host routes", () => {
  it("parses plugin-relative routes and decodes connection names", () => {
    assert.deepEqual(parseRouterRoute("/"), { name: "dashboard" });
    assert.deepEqual(parseRouterRoute("/connections/my%20conn"), { name: "connection", connection: "my conn" });
    assert.deepEqual(parseRouterRoute("/connections/a?x=1#y"), { name: "connection", connection: "a" });
    assert.deepEqual(parseRouterRoute("/connections"), { name: "dashboard" });
    assert.deepEqual(parseRouterRoute("/unknown"), { name: "dashboard" });
    assert.equal(connectionPath("a/b"), "/connections/a%2Fb");
  });
  it("keeps navigation inside the plugin base", () => {
    assert.equal(normalizeBasePath(undefined), "/two-router");
    assert.equal(joinBasePath("/two-router", "/connections/x"), "/two-router/connections/x");
    assert.equal(joinBasePath("/two-router", "/two-router/connections/x"), "/two-router/connections/x");
  });
});
