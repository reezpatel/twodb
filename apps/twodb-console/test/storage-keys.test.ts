import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeObjectKey, storagePrefix } from "../src/storage/keys.js";

describe("workspace + plugin object storage keys", () => {
  it("always binds the prefix to the caller's workspace and plugin", () => {
    assert.equal(storagePrefix("w-1", "demo") + normalizeObjectKey("notes/1.txt"), "workspace/w-1/plugin/demo/notes/1.txt");
  });
  for (const key of ["../console", "/etc/passwd", "a//b", "a/./b", "a\\..\\console"]) {
    it(`rejects ${JSON.stringify(key)}`, () => assert.throws(() => normalizeObjectKey(key)));
  }
});
