import assert from "node:assert/strict";
import { test } from "node:test";
import { thinkingDurationMs, thinkingToNode } from "./trace.js";

test("server duration wins", () => {
  assert.equal(thinkingDurationMs({ text: "x", durationMs: 1234, startedAt: 0, endedAt: 99999 }), 1234);
});

test("client-measured start/end is used when the server has none", () => {
  assert.equal(thinkingDurationMs({ text: "x", durationMs: null, startedAt: 1000, endedAt: 8300 }), 7300);
});

test("running thinking measures against now", () => {
  assert.equal(thinkingDurationMs({ text: "x", startedAt: 1000 }, undefined, 3500), 2500);
});

test("saved row falls back to model timing only without answer text", () => {
  const t = { text: "x", durationMs: null };
  assert.equal(thinkingDurationMs(t, { firstTokenAt: 1000, modelEndedAt: 3000, hasContent: false }), 2000);
  assert.equal(thinkingDurationMs(t, { firstTokenAt: 1000, modelEndedAt: 3000, hasContent: true }), undefined);
});

test("unknown duration is undefined — never a default like 4.2s", () => {
  assert.equal(thinkingToNode({ text: "x", durationMs: null }).durationSeconds, undefined);
  assert.equal(thinkingToNode({ text: "x", startedAt: 0, endedAt: 4200 }).durationSeconds, 4.2);
  const a = thinkingToNode({ text: "x", startedAt: 0, endedAt: 1500 }).durationSeconds;
  const b = thinkingToNode({ text: "x", startedAt: 0, endedAt: 9100 }).durationSeconds;
  assert.notEqual(a, b);
});
