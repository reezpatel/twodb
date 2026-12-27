import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { contentOf } from "../../../app-kit/src/hub/plugin.ts";

test("Publish registers its lazy content where the hub expects it", async () => {
  const source = await readFile(new URL("../hub.ts", import.meta.url), "utf8");
  assert.match(source, /hubPlugin\(/);
  assert.match(source, /id: "publish"/);
  assert.match(source, /content: lazy\(/);
  assert.equal(contentOf("publish"), "main:content:publish");
});
