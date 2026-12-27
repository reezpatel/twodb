import assert from "node:assert/strict";
import { test } from "node:test";
import { labels, pieceAt, pieces, toSaved, toShown, typedAt } from "./names.ts";

const all = [{ id: "A1", name: "Price" }, { id: "B2", name: "price" }, { id: "C3", name: "A {odd}\nname" }, { id: "D4", name: "Größe" }];
test("every name is another one, and has no bracket", () => {
  assert.deepEqual([...labels(all).values()], ["Price", "price (2)", "A odd name", "Größe"]);
});
test("there and back is the same", () => {
  for (const saved of ['{A1} * 2 + {B2}', 'if({C3} = "{A1}", \'a\\\'{B2}\', {D4})', "", "{", '"open {A1}', "{A1}{B2}", "{XX} + 1"]) {
    const shown = toShown(saved, all).text;
    assert.equal(toSaved(shown, all).text, saved, shown);
  }
  assert.equal(toShown('{A1} = "{A1}"', all).text, '{Price} = "{A1}"');
});
test("names in any case, and those that nothing has", () => {
  assert.equal(toSaved("{ PRICE } * {größe}", all).text, "{A1} * {D4}");
  assert.deepEqual(toSaved("1 + {Cost}", all).unknown, { at: 4, name: "Cost" });
  assert.equal(toSaved("{A1}", all).unknown, undefined);
});
test("the same place in both", () => {
  const saved = "{A1} * foo";
  assert.equal(toShown(saved, all, 7).at, "{Price} * ".length);
  assert.equal(toShown(saved, all, 0).at, 0);
  assert.equal(toShown(saved, all, saved.length).at, "{Price} * foo".length);
  assert.equal(toShown("{A1}x", all, 4).at, 7);
});
test("everything belongs to a piece", () => {
  for (const text of ['{a} "b" c1 2.5 <= „x“ \'y', "{never closed", '"\\', "😀 + ä"]) {
    const p = pieces(text);
    assert.equal(p.map((x) => text.slice(x.from, x.to)).join(""), text);
    assert.ok(p.every((x) => x.to > x.from), text);
  }
});
test("what is typed", () => {
  assert.deepEqual(typedAt("1 + dat", 7), { from: 4, to: 7, word: "dat", name: false });
  assert.deepEqual(typedAt("1 + {Pr", 7), { from: 4, to: 7, word: "Pr", name: true });
  assert.deepEqual(typedAt("{Pr} + 1", 3), { from: 0, to: 4, word: "Pr", name: true });
  assert.equal(typedAt("{Pr} + 1", 4), undefined);
  assert.equal(typedAt('"{Pr', 4), undefined);
  assert.equal(typedAt("12", 2), undefined);
  // The next name is not part of this one.
  assert.equal(typedAt("{ + {Price}", 1)!.to, 1);
});
test("where a mistake is marked", () => {
  assert.deepEqual(pieceAt("1 + foo(2)", 4), { from: 4, to: 7 });
  assert.deepEqual(pieceAt("1 +", 3), { from: 2, to: 3 });
  assert.deepEqual(pieceAt("", 0), { from: 0, to: 0 });
});
