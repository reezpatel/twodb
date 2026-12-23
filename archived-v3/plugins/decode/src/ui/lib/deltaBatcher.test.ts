import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeltaBatcher } from "./deltaBatcher.js";

function fakeScheduler() {
  const queue: Array<() => void> = [];
  return {
    schedule: (cb: () => void) => queue.push(cb),
    cancel: (h: unknown) => {
      queue[(h as number) - 1] = () => {};
    },
    tick: () => queue.splice(0).forEach((cb) => cb()),
    size: () => queue.length,
  };
}

test("coalesces many deltas into one flush per frame", () => {
  const s = fakeScheduler();
  const flushes: Array<Record<string, string | undefined>> = [];
  const b = createDeltaBatcher<"text" | "thinking">((x) => flushes.push(x), s.schedule, s.cancel);
  b.push("text", "a");
  b.push("text", "b");
  b.push("thinking", "x");
  assert.equal(s.size(), 1);
  assert.equal(flushes.length, 0);
  s.tick();
  assert.deepEqual(flushes, [{ text: "ab", thinking: "x" }]);
  b.push("text", "c");
  s.tick();
  assert.deepEqual(flushes[1], { text: "c" });
});

test("flushNow delivers synchronously and the frame callback becomes a no-op", () => {
  const s = fakeScheduler();
  const flushes: unknown[] = [];
  const b = createDeltaBatcher<"text">((x) => flushes.push(x), s.schedule, s.cancel);
  b.push("text", "hello");
  b.flushNow();
  assert.equal(flushes.length, 1);
  s.tick();
  assert.equal(flushes.length, 1);
  assert.equal(b.pending(), false);
});

test("clear drops buffered text", () => {
  const s = fakeScheduler();
  const flushes: unknown[] = [];
  const b = createDeltaBatcher<"text">((x) => flushes.push(x), s.schedule, s.cancel);
  b.push("text", "stale");
  b.clear();
  s.tick();
  assert.equal(flushes.length, 0);
});
