import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { blocksToText, collectMentions, collectAssetIds, blocks } from "../shared/blocks.js";

describe("blocks", () => {
  it("composes text fallbacks used for search/notifications", () => {
    const message = blocks(
      "Release 42 is healthy.",
      { type: "actions", elements: [{ type: "button", actionId: "inspect_release", text: "Inspect", value: "release-42" }] },
      { type: "attachment", assetId: "asset-1", filename: "screenshot.png" },
    );
    const text = blocksToText(message);
    assert.equal(text, "Release 42 is healthy.\n[Inspect]\n📎 screenshot.png");
    assert.deepEqual(collectAssetIds(message), ["asset-1"]);
  });

  it("collects mentions from rich-text and context blocks", () => {
    const mentions = collectMentions([
      {
        type: "rich-text",
        elements: [
          { type: "text", text: "ping " },
          { type: "mention", kind: "user", id: "u1", label: "Jane" },
        ],
      },
      { type: "context", elements: [{ text: "cc ", mention: { kind: "bot", id: "b1" } }] },
    ]);
    assert.deepEqual(
      mentions.map((m) => [m.kind, m.id, m.label ?? null]),
      [
        ["user", "u1", "Jane"],
        ["bot", "b1", null],
      ],
    );
  });
});
