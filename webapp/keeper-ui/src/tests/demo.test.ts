import assert from "node:assert/strict";
import test from "node:test";
import { createDemoData } from "../demo/data.ts";
import { createDemoState } from "../demo/fixtures.ts";
import { byPlace } from "../domain.ts";
import type { BoardId, BookmarkId, FolderId, PinId, UserId } from "../types.ts";

test("demo adapter is fully testable and keeps bookmarks/pins independent", async () => {
  const data = createDemoData();
  const initial = await data.start();
  const boardId = "board-reading" as BoardId;
  const bookmarkId = "bookmark-new" as BookmarkId;
  await data.createBookmark(bookmarkId, { folder: null, url: "https://example.com/a", title: "Example", note: "Private", tags: ["demo"] });
  assert.equal((await data.board(boardId))!.items.some((p) => p.url === "https://example.com/a"), false);
  await data.createPin(boardId, "pin-new" as PinId, { kind: "link", url: "https://example.com/a", title: "Example pin", note: "", section: null, tags: [] });
  assert.equal((await data.bookmark(bookmarkId))!.bookmark.note, "Private");
  assert.equal((await data.start()).boards.length, initial.boards.length);
});

test("demo board membership enforces owner transfer ordering and stale-owner conflict", async () => {
  const data = createDemoData();
  const id = "board-product" as BoardId;
  const owner = "user-demo" as UserId;
  const next = "user-maya" as UserId;
  await assert.rejects(() => data.changeMembers(id, [], [owner]), /Transfer ownership/);
  await data.transferBoard(id, owner, next, false);
  assert.equal((await data.board(id))!.board.owner_id, next);
  assert.equal((await data.board(id))!.members.some((m) => m.user_id === owner), true);
  await assert.rejects(() => data.transferBoard(id, owner, "user-noah" as UserId, false), /owner changed/);
});

test("demo pin order changes only after awaited adapter mutation", async () => {
  const data = createDemoData();
  const id = "board-reading" as BoardId;
  const before = (await data.board(id))!.items.map((p) => p.id);
  await data.orderPin(id, before[1]!, null, { before: before[0]! });
  const after = (await data.board(id))!.items.filter((p) => !p.archived).sort(byPlace).map((p) => p.id);
  assert.deepEqual(after, [before[1], before[0]]);
});

test("demo section moves retain the requested global order", async () => {
  const data = createDemoData();
  const id = "board-product" as BoardId;
  const before = (await data.board(id))!.items;
  await data.orderPin(id, before[0]!.id, before[1]!.section_id, { after: before[1]!.id });
  const after = (await data.board(id))!;
  assert.deepEqual(after.items.filter((p) => !p.archived).sort(byPlace).map((p) => p.id), [before[1]!.id, before[0]!.id, before[2]!.id]);
  assert.equal(after.items[0]!.section_id, before[1]!.section_id);
});

test("demo recovery validates original destination and restores independent rows", async () => {
  const data = createDemoData();
  const deleted = await data.deleted();
  const bookmark = deleted.find((item) => item.kind === "bookmark")!;
  assert.equal(bookmark.location_valid, true);
  await data.restore(bookmark);
  assert.equal((await data.bookmark(bookmark.bookmark!.id))!.bookmark.archived, false);
  const board = (await data.deleted()).find((item) => item.kind === "board")!;
  await data.restore(board);
  assert.equal((await data.board(board.board!.board.id))!.board.archived, false);
});

test("demo conflict choices require retained snapshots and dismissal preserves state", async () => {
  const data = createDemoData();
  const issues = (await data.profiles()).issues;
  const conflict = issues.find((i) => i.kind === "conflict")!;
  const reconcile = issues.find((i) => i.kind === "needs_reconcile")!;
  await assert.rejects(() => data.resolveIssue(reconcile.id, "keep_chrome"), /Both retained versions/);
  await data.resolveIssue(conflict.id, "dismiss");
  assert.equal((await data.profiles()).issues.find((i) => i.id === conflict.id)!.state, "dismissed");
});

test("demo folder cycle and import limits fail explicitly", async () => {
  const state = createDemoState();
  const data = createDemoData({ initial: state });
  await assert.rejects(() => data.moveFolder("folder-work" as FolderId, "folder-design" as FolderId), /subtree/);
  await assert.rejects(() => data.importFile({ id: "too-large" as never, format: "html", name: "large.html", content: "x".repeat(10 * 1024 * 1024 + 1), folder: null, duplicates: "preserve" }), /10 MiB/);
});
