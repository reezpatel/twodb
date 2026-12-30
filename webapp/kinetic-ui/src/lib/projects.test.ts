import assert from "node:assert/strict";
import { test } from "node:test";
import { countIn, folderName, foldersTo, runPath } from "./projects.ts";

const folders = [{ id: "a", parent: null, name: "A" }, { id: "b", parent: "a", name: "B" }, { id: "x", parent: "y", name: "X" }, { id: "y", parent: "x", name: "Y" }] as never[];
test("the way to a folder", () => {
  assert.equal(folderName(folders, "b"), "A / B");
  assert.equal(folderName(folders, null), "");
  // It ends, even if two are inside of each other.
  assert.equal(foldersTo(folders, "x").length, 2);
});
test("folders count what is below them", () => {
  const s = { folders, workflows: [{ folder: "a" }, { folder: "b" }, { folder: null }] };
  assert.deepEqual([countIn(s, "a"), countIn(s, "b"), countIn(s, "x")], [2, 1, 0]);
});
test("runs are in their workflow", () => assert.equal(runPath({ workflow: "w", id: "r" }, "s"), "/w/w/runs/r?step=s"));
