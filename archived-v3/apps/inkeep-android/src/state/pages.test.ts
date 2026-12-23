import assert from "node:assert/strict";
import { test } from "node:test";
import { pageFromPath, pagePath } from "./pages";
import { pushPage, recoverPinBoard, replacePage } from "./history";
import { pinIdFromDeepLink } from "./deep-links";

test("pin URLs round-trip with and without board context", () => {
  assert.equal(pagePath({ kind: "pin", pinId: "pin 1", boardId: "board/one" }), "/boards/board%2Fone?pin=pin%201");
  assert.deepEqual(pageFromPath("/boards/board%2Fone?pin=pin%201"), { kind: "pin", pinId: "pin 1", boardId: "board/one" });
  assert.deepEqual(pageFromPath("/pins/pin%201"), { kind: "pin", pinId: "pin 1" });
  assert.deepEqual(pageFromPath("tauri://localhost/boards/a?pin=b"), { kind: "pin", pinId: "b", boardId: "a" });
});

test("existing destinations and invalid or external URLs are handled", () => {
  assert.deepEqual(pageFromPath("/"), { kind: "boards" });
  assert.deepEqual(pageFromPath("/bookmarks/deleted"), { kind: "bookmarks", folderId: "deleted" });
  assert.deepEqual(pageFromPath("/settings"), { kind: "settings" });
  assert.equal(pageFromPath("/unknown"), null);
  assert.equal(pageFromPath("https://elsewhere.example/pins/a"), null);
  assert.equal(pageFromPath("/boards/%E0%A4%A"), null);
});

test("pin navigation pushes and deletion replaces its history entry", () => {
  const board = [{ kind: "board", boardId: "a" } as const];
  const pin = pushPage(board, { kind: "pin", pinId: "b", boardId: "a" });
  assert.equal(pin.length, 2);
  const direct = [{ kind: "boards" } as const, { kind: "pin", pinId: "b" } as const];
  assert.deepEqual(recoverPinBoard(direct, "a"), [
    { kind: "board", boardId: "a" },
    { kind: "pin", pinId: "b", boardId: "a" },
  ]);
  assert.equal(recoverPinBoard(pin, "a"), null);
  assert.deepEqual(replacePage([pin[1]!], { kind: "board", boardId: "a" }), [{ kind: "board", boardId: "a" }]);
});

test("native open-pin events accept IDs and query-form links", () => {
  assert.equal(pinIdFromDeepLink("inkeep://open-pin/a%2Fb"), "a/b");
  assert.equal(pinIdFromDeepLink("inkeep://open-pin?id=a"), "a");
  assert.equal(pinIdFromDeepLink("inkeep://open-pin/%E0%A4%A"), null);
  assert.equal(pinIdFromDeepLink("inkeep://capture"), null);
});
