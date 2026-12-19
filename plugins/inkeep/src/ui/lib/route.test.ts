import assert from "node:assert/strict";
import { test } from "node:test";
import { hostHref, pinRoute, selectedPinFromRoute, viewFromRoute } from "./route";

test("pin routes round-trip encoded board and pin IDs", () => {
  assert.equal(pinRoute(undefined, "pin 1"), "/?pin=pin%201");
  assert.equal(pinRoute("board/one", "pin 1"), "/boards/board%2Fone?pin=pin%201");
  assert.equal(viewFromRoute("/boards/board%2Fone?pin=pin%201").kind, "board");
  assert.deepEqual(viewFromRoute("/boards/board%2Fone?pin=pin%201"), { kind: "board", boardId: "board/one" });
  assert.equal(selectedPinFromRoute("/boards/board%2Fone?pin=pin%201"), "pin 1");
  assert.equal(selectedPinFromRoute("/?foo=bar&pin=pin%201"), "pin 1");
});

test("no selection and malformed board IDs fall back safely", () => {
  assert.equal(selectedPinFromRoute("/"), undefined);
  assert.equal(selectedPinFromRoute("/?pin="), undefined);
  assert.deepEqual(viewFromRoute("/boards/%E0%A4%A"), { kind: "all" });
  assert.deepEqual(viewFromRoute("/settings"), { kind: "settings" });
  assert.deepEqual(viewFromRoute("/bookmarks"), { kind: "bookmarks" });
  assert.deepEqual(viewFromRoute("/deleted"), { kind: "deleted" });
});

test("host navigation includes the plugin base exactly once", () => {
  assert.equal(hostHref("/inkeep", "/"), "/inkeep");
  assert.equal(hostHref("/inkeep", "/boards/a?pin=b"), "/inkeep/boards/a?pin=b");
  assert.equal(hostHref("/inkeep", "/inkeep/boards/a?pin=b"), "/inkeep/boards/a?pin=b");
  assert.equal(hostHref("/inkeep", "/settings"), "/inkeep/settings");
  assert.equal(hostHref(undefined, "/"), "/");
});
