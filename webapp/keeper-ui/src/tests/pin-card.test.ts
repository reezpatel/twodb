import assert from "node:assert/strict";
import test from "node:test";
import { firstPinImage } from "../domain.ts";
import { createDemoState } from "../demo/fixtures.ts";

test("pin cards choose the first image attachment and never another pin's image", () => {
  const board = createDemoState().boards[0]!;
  assert.equal(firstPinImage(board.attachments, "pin-research")?.id, "attachment-cover");
  assert.equal(firstPinImage(board.attachments, "pin-note"), undefined);
  const pin = board.items.find((item) => item.id === "pin-research")!;
  const rows = [
    { ...board.attachments[0]!, id: "later-image" as never, kind: "image/webp", place: "b0" },
    { ...board.attachments[0]!, id: "not-image" as never, kind: "application/pdf", place: "a0" },
    { ...board.attachments[0]!, id: "first-image" as never, kind: "image/png", place: "a1" },
  ];
  assert.equal(firstPinImage(rows, pin.id)?.id, "first-image");
});
