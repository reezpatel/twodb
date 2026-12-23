import assert from "node:assert/strict";
import { test } from "node:test";
import { pluginRoutePath } from "../webapp/src/plugin-route";

test("pluginRoutePath preserves query selection and hash", () => {
  assert.equal(pluginRoutePath("/inkeep/boards/a", "/inkeep", "?pin=pin%201"), "/boards/a?pin=pin%201");
  assert.equal(pluginRoutePath("/inkeep", "/inkeep", "", "#pins"), "/#pins");
  assert.equal(pluginRoutePath("/", "/inkeep", "?pin=a"), "/?pin=a");
});
