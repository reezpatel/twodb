import assert from "node:assert/strict";
import { test } from "node:test";
import { onFirstLine, onLastLine, pushHistory, recallNext, recallPrev } from "./useComposerDraft.js";

test("arrow recall only fires when the caret has no line above / below", () => {
  const text = "one\ntwo";
  // ↑ from the first line is history; ↑ from the second line is cursor movement.
  assert.equal(onFirstLine(text, 0), true);
  assert.equal(onFirstLine(text, 3), true);
  assert.equal(onFirstLine(text, 5), false);
  // ↓ from the last line is history; ↓ from the first line is cursor movement.
  assert.equal(onLastLine(text, 7), true);
  assert.equal(onLastLine(text, 6), true);
  assert.equal(onLastLine(text, 2), false);
  assert.equal(onFirstLine("", 0), true);
  assert.equal(onLastLine("", 0), true);
});

test("↑ walks back through sent messages, ↓ walks forward and restores the draft", () => {
  const history = ["first", "second", "third"];
  const oldest = recallPrev(history, null);
  assert.deepEqual(oldest, { index: 2, value: "third" });
  assert.deepEqual(recallPrev(history, 2), { index: 1, value: "second" });
  assert.deepEqual(recallPrev(history, 1), { index: 0, value: "first" });
  assert.equal(recallPrev(history, 0), null, "nothing older than the first message");
  assert.deepEqual(recallNext(history, 0, "typing"), { index: 1, value: "second" });
  assert.deepEqual(recallNext(history, 2, "typing"), { index: null, value: "typing" }, "past the newest: the draft comes back");
  assert.equal(recallNext(history, null, "typing"), null, "↓ while typing is cursor movement");
  assert.equal(recallPrev([], null), null, "no history, nothing to recall");
});

test("history keeps sent messages, skips the repeat and caps its size", () => {
  assert.deepEqual(pushHistory([], "hello"), ["hello"]);
  assert.deepEqual(pushHistory(["hello"], "hello"), ["hello"], "sending the same text twice stores it once");
  assert.deepEqual(pushHistory(["hello"], "   "), ["hello"], "blank text is not history");
  assert.deepEqual(pushHistory(["a"], " b "), ["a", "b"], "trimmed");
  const many = Array.from({ length: 120 }, (_, i) => `m${i}`);
  const capped = pushHistory(many, "last");
  assert.equal(capped.length, 100);
  assert.equal(capped.at(-1), "last");
});

