import { describe, it } from "node:test";
import assert from "node:assert/strict";

function assertMatches(actual: unknown, expected: Record<string, unknown>) {
  for (const [key, value] of Object.entries(expected)) {
    assert.deepStrictEqual((actual as Record<string, unknown>)[key], value, `field "${key}"`);
  }
}
import { adoptVersions, applyEvent, applyOpsLocal, cascade, sortForFlow } from "./item-store.js";
import type { Item } from "../../shared/model.js";

const mk = (over: Partial<Item> & { id: string }): Item => ({
  boardId: "b",
  key: null,
  type: "shape",
  parentId: null,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  zIndex: 0,
  locked: false,
  pinned: false,
  version: 1,
  data: {},
  createdBy: "u",
  updatedBy: "u",
  createdAt: "",
  updatedAt: "",
  ...over,
});

describe("item store", () => {
  const base = new Map(
    [
      mk({ id: "g", type: "group" }),
      mk({ id: "a", parentId: "g" }),
      mk({ id: "b" }),
      mk({ id: "e", type: "edge", data: { from: { itemId: "a" }, to: { itemId: "b" } } }),
    ].map((i) => [i.id, i]),
  );

  it("cascades deletes to children and attached edges", () => {
    assert.deepStrictEqual([...cascade(base, "g")].sort(), ["a", "e", "g"]);
    const after = applyOpsLocal(base, [{ op: "delete", id: "g" }], "b", "u");
    assert.deepStrictEqual([...after.keys()], ["b"]);
  });

  it("merges data patches and removes null keys", () => {
    const m = new Map([["a", mk({ id: "a", data: { text: "x", icon: "i" } })]]);
    const after = applyOpsLocal(m, [{ op: "update", id: "a", patch: { x: 5, data: { text: "y", icon: null } } }], "b", "u");
    assertMatches(after.get("a"), { x: 5, data: { text: "y" } });
    assert.strictEqual("icon" in after.get("a")!.data, false);
  });

  it("applies events idempotently and ignores stale versions", () => {
    const m = new Map([["a", mk({ id: "a", version: 3, x: 9 })]]);
    const stale = applyEvent(m, { upserts: [mk({ id: "a", version: 2, x: 1 })], deletes: [] });
    assert.strictEqual(stale.get("a")!.x, 9);
    const fresh = applyEvent(stale, { upserts: [mk({ id: "a", version: 4, x: 2 })], deletes: [] });
    assert.strictEqual(fresh.get("a")!.x, 2);
    assert.strictEqual(applyEvent(fresh, { upserts: [], deletes: ["a"] }).size, 0);
  });

  it("adopting acked versions keeps our newer local position", () => {
    const m = new Map([["a", mk({ id: "a", version: 1, x: 50 })]]);
    assertMatches(adoptVersions(m, [mk({ id: "a", version: 2, x: 10 })]).get("a"), { version: 2, x: 50 });
  });

  it("sorts parents before children", () => {
    assert.deepStrictEqual(sortForFlow([mk({ id: "c", parentId: "p" }), mk({ id: "p" })]).map((i) => i.id), ["p", "c"]);
  });
});
