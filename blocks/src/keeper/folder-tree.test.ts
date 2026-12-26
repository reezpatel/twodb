import assert from "node:assert/strict";
import test from "node:test";
import { keeperFolderTree } from "./tree.ts";

test("shared folder primitive retains orphan/cyclic rows as visible roots", () => {
  const tree = keeperFolderTree([
    { id: "a", name: "A", parentId: null },
    { id: "b", name: "B", parentId: "a" },
    { id: "orphan", name: "Orphan", parentId: "missing" },
    { id: "cycle", name: "Cycle", parentId: "cycle" },
  ]);
  assert.equal(tree.length, 3);
  assert.equal(tree.find((n) => n.folder.id === "a")?.children[0]?.folder.id, "b");
  assert.ok(tree.some((n) => n.folder.id === "orphan"));
  assert.ok(tree.some((n) => n.folder.id === "cycle"));
});
