import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { atBase, belowBase } from "../parts/base.ts";

test("addresses stay inside standalone and hub installations", () => {
  assert.equal(atBase("", "/today"), "/today");
  assert.equal(atBase("/w/work/tacktick", "/board/TT/columns"), "/w/work/tacktick/board/TT/columns");
  assert.equal(atBase("/w/work/tacktick/", "/today"), "/w/work/tacktick/today");
  assert.equal(belowBase("/w/work/tacktick", "/w/work/tacktick/board/TT/columns"), "/board/TT/columns");
  assert.equal(belowBase("", "/today"), "/today");
});

test("the hub registers a lazy Tacktick plugin and the standalone site is kept", () => {
  const registration = readFileSync(new URL("../hub.ts", import.meta.url), "utf8");
  assert.match(registration, /hubPlugin\(/);
  assert.match(registration, /lazy\(\(\) => import\("\.\/TacktickHub\.tsx"\)\)/);
  assert.match(readFileSync(new URL("../../../tacktick/src/main.tsx", import.meta.url), "utf8"), /startWebsite\(\{ id: "tacktick"/);
});
