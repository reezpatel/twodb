import assert from "node:assert/strict";
import { test } from "node:test";
import { deletedFolderIds, snapshotFromRows } from "./bookmark-state";
import type { BookmarkFolderRow, BookmarkRow } from "./repository";

const folder = (
  id: string,
  parentId: string | null,
  bookmarkCount: number,
  folderCount: number,
  systemKind: string | null = null,
): BookmarkFolderRow & { bookmark_count: number; folder_count: number } => ({
  id,
  workspace_id: "w",
  name: id,
  parent_id: parentId,
  position: 0,
  system_kind: systemKind,
  prev_parent_id: null,
  rev: 1,
  updated_at: new Date(0),
  created_by: null,
  created_at: new Date(0),
  bookmark_count: bookmarkCount,
  folder_count: folderCount,
});
const bookmark = (id: string, folderId: string | null): BookmarkRow => ({
  id,
  workspace_id: "w",
  folder_id: folderId,
  url: "https://example.com",
  title: id,
  description: null,
  favicon_key: null,
  favicon_content_type: null,
  favicon_fetched_at: null,
  position: 0,
  prev_folder_id: null,
  rev: 1,
  updated_at: new Date(0),
  created_by: null,
  created_at: new Date(0),
});

test("bookmark snapshot includes nested bookmark and folder counts", () => {
  const rows = [folder("root", null, 6, 2), folder("child", "root", 4, 1), folder("leaf", "child", 2, 0)];
  const state = snapshotFromRows(rows, [bookmark("one", "root"), bookmark("two", "leaf")], "deleted", new Set(["deleted"]), 42);
  assert.deepEqual(
    state.folders.map(({ id, bookmarkCount, folderCount }) => ({ id, bookmarkCount, folderCount })),
    [
      { id: "root", bookmarkCount: 6, folderCount: 2 },
      { id: "child", bookmarkCount: 4, folderCount: 1 },
      { id: "leaf", bookmarkCount: 2, folderCount: 0 },
    ],
  );
  assert.equal(state.rev, 42);
});

test("bookmark snapshot marks a complete deleted subtree, not just its root", () => {
  const rows = [folder("deleted", null, 2, 1, "deleted"), folder("nested", "deleted", 1, 0), folder("live", null, 0, 0)];
  const deleted = deletedFolderIds(rows, "deleted");
  assert.deepEqual([...deleted].sort(), ["deleted", "nested"]);
  const state = snapshotFromRows(rows, [bookmark("live", "live"), bookmark("dead", "nested")], "deleted", deleted, 1);
  assert.deepEqual(
    state.folders.map((row) => row.deleted),
    [true, true, false],
  );
  assert.deepEqual(
    state.bookmarks.map((row) => row.deleted),
    [false, true],
  );
});
