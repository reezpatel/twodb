import assert from "node:assert/strict";
import { test } from "node:test";
import { findIn, openLevels, openTo, rowsOf, shortOf, toExpression } from "./json.ts";

test("paths as expressions", () => {
  assert.equal(toExpression("steps.a", ["b", 0, "odd key"]), "steps.a.b[0]['odd key']");
  assert.equal(toExpression("", ["a", "b"]), "a.b");
  assert.equal(toExpression("trigger", []), "trigger");
  assert.equal(toExpression("x", ["it's", "a\\b", "ä", "1a", "", "a\nb"]), "x['it\\'s']['a\\\\b']['ä']['1a']['']['a\\nb']");
  // "0" is a name here, not a place in a list.
  assert.equal(toExpression("x", ["0", 0]), "x['0'][0]");
});
test("only what is open", () => {
  const v = { a: { b: [1, 2] }, c: null, d: {} };
  assert.deepEqual(rowsOf(v, new Set()).map((r) => r.id), ["[]"]);
  assert.deepEqual(rowsOf(v, new Set(openLevels(v, 1))).map((r) => r.parts.join(".")), ["", "a", "c", "d"]);
  const all = rowsOf(v, new Set(openLevels(v, 9)));
  assert.deepEqual(all.map((r) => [r.parts.join("."), r.depth, r.count]), [["", 0, 3], ["a", 1, 1], ["a.b", 2, 2], ["a.b.0", 3, undefined], ["a.b.1", 3, undefined], ["c", 1, undefined], ["d", 1, 0]]);
});
test("long lists in groups", () => {
  const v = { list: Array.from({ length: 25_050 }, (_, i) => i) };
  const at = (parts: (string | number)[]) => rowsOf(v, new Set(openTo(v, parts)));
  const rows = at(["list", 25_049]);
  // The list has 3 groups, the last one has 51, and that has 50 entries.
  assert.equal(rows.length, 1 + 1 + 3 + 51 + 50);
  assert.equal(rows.at(-1)?.value, 25_049);
  assert.ok(at(["list", 0]).some((r) => r.value === 0));
  assert.equal(rowsOf(v, new Set(openLevels(v, 2))).length, 5);
});
test("searching", () => {
  const v = { Name: "x", list: [{ name: "Anna" }, "an", 12, null], n: 0 };
  assert.deepEqual(findIn(v, "name"), [["Name"], ["list", 0, "name"]]);
  assert.deepEqual(findIn(v, "AN"), [["list", 0, "name"], ["list", 1]]);
  assert.deepEqual(findIn(v, "null"), [["list", 3]]);
  assert.deepEqual(findIn(v, ""), []);
  assert.equal(findIn(Array(50).fill("a"), "a", 10).length, 10);
  assert.deepEqual(findIn("text", "ex"), [[]]);
});
test("closed values in a few words", () => {
  assert.equal(shortOf([1]), "1 entry");
  assert.equal(shortOf({ a: 1, b: 2 }), "a, b");
  assert.equal(shortOf({}), "no fields");
});
