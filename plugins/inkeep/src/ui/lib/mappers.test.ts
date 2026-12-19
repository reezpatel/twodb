import assert from "node:assert/strict";
import test from "node:test";
import type { Bookmark, BookmarkFolder } from "./inkeep-client";
import { toBookmarkFolderTree, toBookmarkRow } from "./mappers";

function folder(overrides: Partial<BookmarkFolder> & Pick<BookmarkFolder, "id" | "name">): BookmarkFolder {
  return {
    parentId: null,
    position: 1,
    bookmarkCount: 0,
    systemKind: null,
    createdBy: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("toBookmarkFolderTree preserves nesting, ordering, counts, and orphan fallback", () => {
  const tree = toBookmarkFolderTree([
    folder({ id: "child", name: "Child", parentId: "second", bookmarkCount: 2 }),
    folder({ id: "second", name: "Second", position: 2 }),
    folder({ id: "orphan", name: "Orphan", parentId: "missing", position: 3 }),
    folder({ id: "first", name: "First", position: 1 }),
  ]);

  assert.deepEqual(
    tree.map((node) => node.id),
    ["first", "second", "orphan"],
  );
  assert.equal(tree[1]?.children[0]?.id, "child");
  assert.equal(tree[1]?.children[0]?.count, 2);
});

test("toBookmarkRow retains edit and folder data needed by controlled Blocks views", () => {
  const bookmark: Bookmark = {
    id: "bookmark-1",
    folderId: "folder-1",
    url: "https://www.example.com/article",
    title: "Example",
    description: "A description",
    hasFavicon: true,
    faviconUrl: "https://assets.example.com/favicon",
    createdBy: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  assert.deepEqual(toBookmarkRow(bookmark), {
    id: "bookmark-1",
    folderId: "folder-1",
    url: "https://www.example.com/article",
    title: "Example",
    description: "A description",
    hostLabel: "example.com",
    faviconSrc: "https://assets.example.com/favicon",
  });
});
