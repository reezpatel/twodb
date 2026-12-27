import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { childrenOf, contextOf, get, kept, labelled, placeOf, set, value, withEntered, type Entered } from "./surface.ts";

const data = { list: [{ id: "a", title: "One" }, { id: "b", title: "Two" }], "a/b": { "~": 1 }, by: { x: { n: 1 } } };

test("places", () => {
  strictEqual(placeOf("title", "/list/1"), "/list/1/title");
  strictEqual(placeOf(".", "/list/1"), "/list/1");
  strictEqual(placeOf("/title", "/list/1"), "/title");
  strictEqual(get(data, "/a~1b/~0"), 1);
  strictEqual(get(data, "/list/7/title"), undefined);
  // Nothing that is not data.
  strictEqual(get(data, "/constructor/name"), undefined);
  strictEqual(value({ "@path": "title" }, data, "/list/0"), "One");
  strictEqual(value("title", data, ""), "title");
});
test("a changed copy", () => {
  const next = set(data, "/list/1/title", "New") as typeof data;
  deepStrictEqual([next.list[1]!.title, data.list[1]!.title, next.list[0] === data.list[0]], ["New", "Two", true]);
  deepStrictEqual(set(undefined, "/a/b", 1), { a: { b: 1 } });
  strictEqual(({} as Record<string, unknown>)["polluted"], undefined);
  set({}, "/__proto__/polluted", 1);
  strictEqual(({} as Record<string, unknown>)["polluted"], undefined);
});
test("children of a list keep their key when others go away", () => {
  const all = childrenOf({ path: "/list", componentId: "row" }, data, "");
  deepStrictEqual(all.map((c) => [c.id, c.base, c.key]), [["row", "/list/0", "a"], ["row", "/list/1", "b"]]);
  deepStrictEqual(childrenOf({ path: "/by", componentId: "row" }, data, "").map((c) => c.base), ["/by/x"]);
  strictEqual(childrenOf({ path: "/many", componentId: "row" }, { many: Array(9_000).fill(0) }, "").length, 500);
  deepStrictEqual(childrenOf({ path: "/nothing", componentId: "row" }, data, ""), []);
});
test("what a control sends", () => {
  const action = { event: { name: "save", context: { id: { "@path": "id" }, all: true, none: { "@path": "/x" } } } };
  deepStrictEqual(contextOf(action, data, "/list/1"), { name: "save", context: { id: "b", all: true, none: null } });
  strictEqual(contextOf({}, data, ""), undefined);
});
test("labels", () => {
  deepStrictEqual(labelled({ a: 1 }), [{ label: "a", value: 1 }]);
  deepStrictEqual(labelled([{ label: "a", value: 1 }, 5]), [{ label: "a", value: 1 }]);
});
test("what was entered stays until the server changes the same thing", () => {
  const entered: Entered = new Map([["/title", { value: "Mine", was: "" }], ["/done", { value: true, was: false }]]);
  deepStrictEqual(withEntered({ title: "", done: false, n: 1 }, entered), { title: "Mine", done: true, n: 1 });
  strictEqual(kept(entered, { title: "", done: false, n: 2 }), entered);
  deepStrictEqual([...kept(entered, { title: "Of Nora", done: false }).keys()], ["/done"]);
  deepStrictEqual([...kept(entered, { title: "", done: true }).keys()], ["/title"]);
});
