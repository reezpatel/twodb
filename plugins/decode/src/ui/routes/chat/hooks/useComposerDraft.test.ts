import assert from "node:assert/strict";
import { test } from "node:test";
import { onFirstLine, onLastLine, pushHistory, readDraft, readHistory, recallNext, recallPrev, writeDraft, writeHistory } from "./useComposerDraft.js";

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


/** Minimal sessionStorage stand-in (the helpers must never throw when it is missing too). */
function withStorage(run: () => void) {
  const map = new Map<string, string>();
  const g = globalThis as { sessionStorage?: Storage };
  const previous = g.sessionStorage;
  g.sessionStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
  try {
    run();
  } finally {
    if (previous === undefined) delete g.sessionStorage;
    else g.sessionStorage = previous;
  }
}

test("drafts and history are stored per session and survive a switch", () => {
  withStorage(() => {
    writeDraft("s1", "half-typed message");
    writeDraft("s2", "other session");
    assert.equal(readDraft("s1"), "half-typed message");
    assert.equal(readDraft("s2"), "other session");
    assert.equal(readDraft("s3"), "", "a session with no draft starts empty");
    // Switching back finds the draft again.
    assert.equal(readDraft("s1"), "half-typed message");
    // Empty draft clears the entry instead of storing an empty string.
    writeDraft("s1", "");
    assert.equal(readDraft("s1"), "");

    writeHistory("s1", ["one", "two"]);
    writeHistory("s2", ["other"]);
    assert.deepEqual(readHistory("s1"), ["one", "two"]);
    assert.deepEqual(readHistory("s2"), ["other"]);
    assert.deepEqual(readHistory("s3"), []);
  });
});

test("a corrupt or missing store degrades to empty instead of throwing", () => {
  withStorage(() => {
    globalThis.sessionStorage.setItem("decode.draft-history.s1", "{not json");
    assert.deepEqual(readHistory("s1"), []);
    globalThis.sessionStorage.setItem("decode.draft-history.s1", JSON.stringify(["ok", 3, null]));
    assert.deepEqual(readHistory("s1"), ["ok"], "non-strings are dropped");
  });
  // Storage unavailable (private mode): reads are empty, writes are no-ops.
  assert.equal(readDraft("s1"), "");
  assert.deepEqual(readHistory("s1"), []);
  writeDraft("s1", "x");
  writeHistory("s1", ["x"]);
});
