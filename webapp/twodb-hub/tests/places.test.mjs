import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// A plugin added twice would otherwise take the place of the next app in a merge.
test("every workspace app has one hub entry", () => {
  const source = fs.readFileSync(new URL("../src/parts/places.tsx", import.meta.url), "utf8");
  const list = source.match(/export const apps:[\s\S]*?\n\];/)?.[0] ?? "";
  const ids = [...list.matchAll(/\n\s+id: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `duplicate app ids: ${ids.join(", ")}`);
  for (const id of ["publish", "keeper", "twodrive"]) assert.ok(ids.includes(id), `${id} is not in the hub`);
});
