import assert from "node:assert/strict";
import test from "node:test";
import { canMoveLibraryFolder, flattenLibraryFolders, planLibraryMove, validateLibraryMove } from "./library-move.ts";

const folders = [
  { id: "work", name: "Work", parent: null },
  { id: "design", name: "Design", parent: "work" },
  { id: "research", name: "Research", parent: "design" },
  { id: "reading", name: "Reading", parent: null },
];

test("nested folders are visible parent-before-child and cycles are refused", () => {
  assert.deepEqual(flattenLibraryFolders(folders).map(({ folder, depth }) => [folder.id, depth]), [["work", 0], ["design", 1], ["research", 2], ["reading", 0]]);
  assert.match(canMoveLibraryFolder("work", "research", folders)!, /subtree/);
  assert.match(canMoveLibraryFolder("work", "work", folders)!, /itself/);
  assert.equal(canMoveLibraryFolder("work", "reading", folders), null);
});

test("a mixed move moves selected roots and all descendants without duplicate bookmark moves", () => {
  assert.deepEqual(planLibraryMove("reading", { bookmarks: ["outside", "inside", "outside"], folders: ["work", "design", "work"] }, folders, { outside: null, inside: "research" }), { folderMoves: ["work"], bookmarkMoves: ["outside"] });
  assert.equal(validateLibraryMove("design", { bookmarks: [], folders: ["work"] }, folders), "Choose a folder outside this folder’s subtree.");
  assert.throws(() => planLibraryMove(null, { bookmarks: [], folders: [] }, folders, {}), /at least one/);
});
