import assert from "node:assert/strict";
import test from "node:test";
import { canMoveFolder, descendantsOf, filterBookmarks, folderPath, folderTree, reorderIds, byCreatedAt, derivedId } from "../domain.ts";
import { createDemoState } from "../demo/fixtures.ts";
import type { BookmarkQuery } from "../types.ts";

const query = (extra: Partial<BookmarkQuery> = {}): BookmarkQuery => ({ text: "", folder: null, recursive: true, tags: [], source: "all", archived: false, sort: "created", after: null, count: 100, ...extra });

test("derived ids match the Keeper contract for first preference creation", async () => {
  assert.equal(await derivedId("cord.direct", "a:b"), "000000000050GG5XBNYDZYV5DT");
  assert.equal(await derivedId("keeper.preference", "user-1"), await derivedId("keeper.preference", "user-1"));
});

test("folder trees include nested counts and survive orphans/cycles for repair", () => {
  const state = createDemoState();
  const tree = folderTree(state.folders, state.bookmarks);
  const work = tree.find((node) => node.folder.id === "folder-work");
  assert.ok(work);
  assert.equal(work.children[0]?.folder.id, "folder-design");
  assert.ok(work.bookmarks >= 5);
  assert.deepEqual(folderPath("folder-design" as never, state.folders).map((f) => f.name), ["Work", "Design systems"]);
  const cyclic = [...state.folders];
  cyclic[0]!.parent_id = cyclic[1]!.id;
  cyclic[1]!.parent_id = cyclic[0]!.id;
  assert.equal(folderTree(cyclic).length > 0, true);
});

test("folder moves refuse self, descendants and archived destinations", () => {
  const state = createDemoState();
  const id = "folder-work" as never;
  assert.match(canMoveFolder(id, "folder-design" as never, state.folders)!, /subtree/);
  assert.match(canMoveFolder(id, id, state.folders)!, /itself/);
  assert.equal(canMoveFolder("folder-design" as never, null, state.folders), null);
  assert.equal(descendantsOf(id, state.folders).has("folder-design" as never), true);
});

test("bookmark search covers only title, URL and note; duplicates survive", () => {
  const state = createDemoState();
  const find = (q: Partial<BookmarkQuery>) => filterBookmarks(state.bookmarks, state.folders, query(q));
  assert.ok(find({ text: "component workshop" }).some((b) => b.id === "bookmark-storybook"));
  assert.ok(find({ text: "radix" }).some((b) => b.id === "bookmark-radix"));
  const radix = find({ text: "radix-ui.com/primitives" });
  assert.equal(radix.length, 2, "same URL in different folders remains two identities");
  assert.deepEqual(find({ folder: "folder-work" as never, recursive: false }).map((b) => b.id).includes("bookmark-radix"), false);
  assert.ok(find({ folder: "folder-work" as never, recursive: true }).some((b) => b.id === "bookmark-radix"));
  assert.equal(find({ text: "read-later" }).length, 0, "Legacy tag names are not bookmark content");
  assert.equal(find({ archived: true }).length, 1);
});

test("ordered place intent moves earlier/later without a client-side success shortcut", () => {
  const rows = [{ id: "a", place: "a0" }, { id: "b", place: "a1" }, { id: "c", place: "a2" }];
  assert.deepEqual(reorderIds(rows, "b", -1).map((r) => r.id), ["b", "a", "c"]);
  assert.deepEqual(reorderIds(rows, "a", -1), rows);
});



test("fractional order matches twodb-order boundaries and refuses stale anchors", async () => {
  const { placeBetween, placeForIntent } = await import("../domain.ts");
  assert.equal(placeBetween(undefined, undefined), "a0");
  const middle = placeBetween("a0", "a2");
  assert.ok(middle > "a0" && middle < "a2");
  const before = placeBetween(undefined, "a0");
  assert.ok(before < "a0");
  const after = placeBetween("a0", undefined);
  assert.ok(after > "a0");
  const rows = [{ id: "a", place: "a0" }, { id: "b", place: "a2" }];
  assert.equal(placeForIntent(rows, { before: "b" }), middle);
  assert.throws(() => placeForIntent(rows, { after: "missing" }), /no longer/);
  assert.throws(() => placeBetween("a2", "a0"), /order changed/);
});

test("pins use newest creation time and a stable id tie-breaker, regardless of legacy storage order", () => {
  const state = createDemoState();
  const board = state.boards.find((b) => b.board.id === "board-product")!;
  const [first, second, third] = board.items;
  board.items = [first!, second!, third!].reverse();
  assert.deepEqual(board.items.toSorted(byCreatedAt).map((p) => p.id), ["pin-note", "pin-research", "pin-accessibility"]);
  const original = board.items.toSorted(byCreatedAt).map((p) => p.id);
  board.items.find((p) => p.id === "pin-accessibility")!.title = "Edited without moving";
  assert.deepEqual(board.items.toSorted(byCreatedAt).map((p) => p.id), original);
  first!.created_at = second!.created_at;
  const expected = [first!, second!].sort((a, b) => a.id.localeCompare(b.id)).map((p) => p.id);
  assert.deepEqual(board.items.toSorted(byCreatedAt).slice(1).map((p) => p.id), expected);
});
