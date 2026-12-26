import assert from "node:assert/strict";
import { test } from "node:test";
import { between, fromTabs, indexAt, moved, starts, tiled, toTabs } from "./geometry.ts";

test("which columns are seen", () => {
  const p = starts([100, 50, 200]);
  assert.deepEqual(p, [0, 100, 150, 350]);
  assert.equal(indexAt(p, 99), 0);
  assert.equal(indexAt(p, 100), 1);
  assert.deepEqual(between(p, 0, 100), [0, 1]);
  assert.deepEqual(between(p, 99, 101), [0, 2]);
  assert.deepEqual(between(p, 150, 900), [2, 3]);
  assert.deepEqual(between([0], 0, 900), [0, 0]);
});
test("cells as text", () => {
  const all = [["a", "b\tc", 'say "hi"'], ["", "two\nlines", "1.5"]];
  assert.equal(toTabs(all), 'a\t"b\tc"\t"say ""hi"""\n\t"two\nlines"\t1.5');
  assert.deepEqual(fromTabs(toTabs(all)), all);
  assert.deepEqual(fromTabs("a\tb\r\nc\td\r\n"), [["a", "b"], ["c", "d"]]);
  // A quote that somebody just wrote is a letter.
  assert.deepEqual(fromTabs('"quoted" word\tb'), [['"quoted" word', "b"]]);
  assert.deepEqual(fromTabs('5" pipe'), [['5" pipe']]);
  assert.deepEqual(fromTabs('"open'), [['"open']]);
  assert.deepEqual(fromTabs(""), [[""]]);
  assert.deepEqual(fromTabs("a\n\nb"), [["a"], [""], ["b"]]);
});
test("pasting into a marked range", () => {
  assert.deepEqual(tiled([["x"]], 2, 2), [["x", "x"], ["x", "x"]]);
  assert.deepEqual(tiled([["a"], ["b"]], 4, 1), [["a"], ["b"], ["a"], ["b"]]);
  assert.deepEqual(tiled([["a"], ["b"]], 3, 1), [["a"], ["b"]]);
  assert.deepEqual(tiled([["a", "b"], ["c"]], 1, 1), [["a", "b"], ["c", ""]]);
});
test("moving in a list", () => {
  const all = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const ids = (id: string, before: string | null) => moved(all, id, before).map((x) => x.id).join("");
  assert.equal(ids("a", null), "bca");
  assert.equal(ids("c", "a"), "cab");
  assert.equal(ids("b", "b"), "abc");
  assert.equal(ids("x", "a"), "abc");
});
