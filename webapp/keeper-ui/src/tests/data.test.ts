import assert from "node:assert/strict";
import test from "node:test";
import { keeperData } from "../data.ts";
import { createDemoState, demoOverview, summaryOf } from "../demo/fixtures.ts";
import type { Host, KeeperDataSnapshot, Methods, RecoveryItem } from "../types.ts";

function recordingHost() {
  const calls: { method: string; params: unknown }[] = [];
  const state = createDemoState();
  const snapshot = (): KeeperDataSnapshot => ({ boards: state.boards.map((board) => ({ summary: summaryOf(board), items: board.items, tags: board.tags, pin_tags: board.pin_tags, attachments: board.attachments })), folders: state.folders, bookmarks: state.bookmarks, tags: state.tags, links: state.links, profiles: state.profiles, roots: state.roots, nodes: [], issues: state.issues, preference: state.preference });
  const host = {
    async call(method: string, params: unknown) {
      calls.push({ method, params });
      if (method === "keeper.start") return demoOverview(state);
      if (method === "keeper.data") return snapshot();
      if (method === "kernel.members") return state.people;
      if (method === "kernel.me") return { user: "user-demo" };
      if (method === "keeper.link.refresh") return { target: (params as { target: unknown }).target, state: "pending", fetched_at: null, health_state: "unchecked", final_url: "" };
      return null;
    },
  } as unknown as Host;
  return { host, calls, snapshot };
}

test("production adapter reads the checked web snapshot and calls reviewed methods", async () => {
  const { host, calls } = recordingHost();
  const data = keeperData(host);
  await data.start();
  const library = await data.library();
  assert.ok(library.bookmarks.length > 5);
  await data.workspaceMembers();
  await data.refresh({ Bookmark: { id: "bookmark-storybook" as never } });
  assert.deepEqual(calls.map((c) => c.method), ["keeper.start", "keeper.data", "kernel.members", "keeper.link.refresh"]);
});

test("pin attachment uploads use the row id, and failed files roll back without touching bookmarks", async () => {
  const { host, calls } = recordingHost();
  const files: Blob[] = [];
  host.sendFile = async (_link, file, progress) => { files.push(file); progress(1); };
  host.openFile = () => {};
  const data = keeperData(host);
  await data.addPinAttachment("board-product" as never, "pin-research" as never, "attachment-one" as never, new Blob(["first"], { type: "text/plain" }), "one.txt", "text/plain");
  await data.addPinAttachment("board-product" as never, "pin-research" as never, "attachment-two" as never, new Blob(["second"], { type: "application/pdf" }), "two.pdf", "application/pdf");
  const uploads = calls.filter((call) => call.method === "kernel.file.upload_link");
  assert.deepEqual(uploads.map((call) => call.params), [
    { table: "keeper__pin_attachment", key: ["attachment-one"], file: (calls.find((call) => call.method === "keeper.pin.attachment.add")!.params as { attachment: { file: string } }).attachment.file, kind: "text/plain", size: 5 },
    { table: "keeper__pin_attachment", key: ["attachment-two"], file: (calls.filter((call) => call.method === "keeper.pin.attachment.add")[1]!.params as { attachment: { file: string } }).attachment.file, kind: "application/pdf", size: 6 },
  ]);
  assert.equal(files.length, 2);
  assert.equal(calls.filter((call) => call.method === "kernel.file.finish").length, 2);
  assert.equal(calls.some((call) => JSON.stringify(call.params).includes("bookmark") && call.method.includes("attachment")), false);
  await data.openPinAttachment((await data.board("board-product" as never))!.attachments[0]!);
  assert.equal(calls.at(-1)!.method, "kernel.file.download_link");
  assert.deepEqual((calls.at(-1)!.params as { key: string[] }).key, ["attachment-cover"]);

  host.sendFile = async () => { throw new Error("upload failed"); };
  await assert.rejects(() => data.addPinAttachment("board-product" as never, "pin-research" as never, "attachment-failed" as never, new Blob(["bad"]), "bad.txt", "text/plain"), /upload failed/);
  assert.equal(calls.some((call) => call.method === "keeper.pin.attachment.remove" && JSON.stringify(call.params).includes("attachment-failed")), true);
});

test("bookmark edits use keeper.edit with current server projection retained", async () => {
  const { host, calls } = recordingHost();
  await keeperData(host).saveBookmark("bookmark-storybook" as never, { title: "Changed", tags: ["design"] });
  const call = calls.at(-1)!;
  assert.equal(call.method, "keeper.edit");
  const operation = (call.params as { operation: { SaveBookmark: { bookmark: Record<string, unknown>; tags: string[] } } }).operation.SaveBookmark;
  assert.equal(operation.bookmark.title, "Changed");
  assert.equal(operation.bookmark.resolved_title, "Storybook documentation");
  assert.deepEqual(operation.tags, ["design"]);
});

test("pin edits preserve created_at and send no place or ordering operation", async () => {
  const { host, calls } = recordingHost();
  const before = (await keeperData(host).board("board-reading" as never))!.items.find((p) => p.id === "pin-local-first")!;
  await keeperData(host).savePin("board-reading" as never, before.id, { title: "Edited without moving" });
  const operation = (calls.at(-1)!.params as { operation: { SavePin: { pin: Record<string, unknown>; tags: string[] } } }).operation.SavePin;
  assert.equal(operation.pin.created_at, before.created_at);
  assert.equal("place" in operation.pin, false);
  assert.equal("OrderPin" in (calls.at(-1)!.params as { operation: object }).operation, false);
});

test("moving a pin to a board has no destination place", async () => {
  const { host, calls } = recordingHost();
  await keeperData(host).movePin("board-reading" as never, "pin-local-first" as never, "board-product" as never, "pin-moved" as never, null, false);
  assert.deepEqual(calls.at(-1)!.params, { source_board: "board-reading", source_pin: "pin-local-first", destination_board: "board-product", destination_pin: "pin-moved", section: null, move: false });
});

test("restore defaults to previous location but an explicit Unsorted choice stays distinct", async () => {
  const { host, calls, snapshot } = recordingHost();
  const bookmark = snapshot().bookmarks.find((b) => b.archived)!;
  const item: RecoveryItem = { key: "bookmark", kind: "bookmark", title: bookmark.title, detail: bookmark.url, original_location: "Reading", location_valid: true, deletion_origin: "chrome", archived_at: bookmark.created_at, bookmark };
  await keeperData(host).restore(item);
  assert.match(JSON.stringify(calls.at(-1)!.params), /folder-reading/);
  await keeperData(host).restore(item, null);
  assert.match(JSON.stringify(calls.at(-1)!.params), /restore_folder":null/);
});

test("refresh response is a queued snapshot, not completed metadata", async () => {
  const { host } = recordingHost();
  const result = await keeperData(host).refresh({ Bookmark: { id: "b" as never } });
  assert.equal(result.state, "pending");
  assert.equal(result.fetched_at, null);
});

test("board create sends its description and emoji, and board saves retain both", async () => {
  const { host, calls } = recordingHost();
  const data = keeperData(host);
  await data.createBoard("board-new" as never, "New research", [], "  Why this board exists  ", "🧭");
  assert.deepEqual(calls.at(-1), {
    method: "keeper.board.create",
    params: { id: "board-new", name: "New research", description: "  Why this board exists  ", icon: "🧭", kind: "private", members: [] },
  });
  await data.saveBoard("board-product" as never, { name: "Product research" });
  const saved = (calls.at(-1)!.params as { values: { name: string; description: string; icon: string } }).values;
  assert.equal(saved.name, "Product research");
  assert.equal(saved.description, "A shared reading list for our next product cycle.");
  assert.equal(saved.icon, "🧭");
});

test("adapter type keeps generated shared kernel methods available", () => {
  const method: keyof Methods = "keeper.board.transfer";
  assert.equal(method, "keeper.board.transfer");
});
