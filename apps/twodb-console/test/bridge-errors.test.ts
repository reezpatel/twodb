import assert from "node:assert/strict";
import { test } from "node:test";
import { bridgeErrorMessage } from "../src/runtime/registry.js";

test("bridge errors preserve the downstream message without an invocation payload", () => {
  const error = new Error("FiberFailure: HostError");
  Object.assign(error, { cause: { error: { message: "Plugin invocation deadline exceeded", payload: { secret: "do-not-include" } } } });
  assert.equal(bridgeErrorMessage(error), "Plugin invocation deadline exceeded");
  assert.equal(bridgeErrorMessage(new Error("Stream not found or expired")), "Stream not found or expired");
  assert.equal(bridgeErrorMessage({ cause: { error: { message: "runner is offline" } } }), "runner is offline");
});
