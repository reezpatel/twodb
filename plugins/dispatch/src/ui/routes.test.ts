import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDispatchRoute } from "./DispatchApp.js";
import { joinBasePath, normalizeBasePath } from "./lib/dispatch-context.js";

describe("Dispatch host routes", () => {
  it("parses plugin-relative routes and decodes identifiers", () => {
    assert.deepEqual(parseDispatchRoute("/"), { name: "overview" });
    assert.deepEqual(parseDispatchRoute("/jobs"), { name: "jobs" });
    assert.deepEqual(parseDispatchRoute("/jobs/job%201"), { name: "job", id: "job 1" });
    assert.deepEqual(parseDispatchRoute("/unknown"), { name: "overview" });
  });
  it("keeps navigation inside the plugin base", () => {
    assert.equal(normalizeBasePath(undefined), "/dispatch");
    assert.equal(joinBasePath("/dispatch", "/jobs/1"), "/dispatch/jobs/1");
    assert.equal(joinBasePath("/dispatch", "/dispatch/jobs/1"), "/dispatch/jobs/1");
  });
});
