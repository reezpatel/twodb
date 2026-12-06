import assert from "node:assert/strict";
import { test } from "node:test";
import { StreamStore } from "./streams.js";

const usage = { inputTokens: null, outputTokens: null, toolNames: [] };
const tick = () => new Promise((r) => setTimeout(r, 5));

test("buffers chunks with seq numbers and finishes", async () => {
  const store = new StreamStore();
  const { streamId } = store.start("w", async (write) => {
    write("data: a\n\n");
    write("data: b\n\n");
    return { ok: true, status: 200, usage };
  })!;
  await tick();
  const r = (await store.poll("w", streamId, 0))!;
  assert.deepEqual(r.chunks.map((c) => c.seq), [1, 2]);
  assert.equal(r.nextAfter, 2);
  assert.equal(r.done, true);
  assert.equal(r.error, undefined);
  const again = (await store.poll("w", streamId, 2))!;
  assert.deepEqual(again.chunks, []);
  assert.equal(again.done, true);
});

test("long-poll wakes on new chunk and on done; times out empty", async () => {
  const store = new StreamStore({ pollWaitMs: 50 });
  let release!: () => void;
  let push!: (s: string) => void;
  const { streamId } = store.start("w", (write) => {
    push = write;
    return new Promise((res) => (release = () => res({ ok: true, status: 200, usage })));
  })!;
  const empty = (await store.poll("w", streamId, 0))!;
  assert.deepEqual(empty, { chunks: [], nextAfter: 0, done: false });
  const p = store.poll("w", streamId, 0);
  push("x");
  assert.deepEqual((await p)!.chunks, [{ seq: 1, data: "x" }]);
  const p2 = store.poll("w", streamId, 1);
  release();
  assert.equal((await p2)!.done, true);
});

test("workspace isolation and unknown ids", async () => {
  const store = new StreamStore();
  const { streamId } = store.start("w", async () => ({ ok: true, status: 200, usage }))!;
  assert.equal(await store.poll("other", streamId, 0), undefined);
  assert.equal(store.cancel("other", streamId), false);
  assert.equal(await store.poll("w", "nope", 0), undefined);
});

test("provider error body surfaces as error", async () => {
  const store = new StreamStore();
  const { streamId } = store.start("w", async () => ({ ok: false, status: 401, usage, body: '{"error":"bad key"}' }))!;
  await tick();
  const r = (await store.poll("w", streamId, 0))!;
  assert.deepEqual(r.error, { status: 401, message: '{"error":"bad key"}' });
  assert.equal(r.status, 401);
});

test("thrown upstream failure becomes error", async () => {
  const store = new StreamStore();
  const { streamId } = store.start("w", async () => {
    throw new Error("boom");
  })!;
  await tick();
  const r = (await store.poll("w", streamId, 0))!;
  assert.equal(r.done, true);
  assert.deepEqual(r.error, { status: 502, message: "boom" });
});

test("cancel aborts upstream", async () => {
  const store = new StreamStore();
  let aborted = false;
  const { streamId } = store.start("w", (write, signal) => {
    write("data: 1\n\n");
    return new Promise((res) =>
      signal.addEventListener("abort", () => {
        aborted = true;
        res({ ok: true, status: 200, usage });
      }),
    );
  })!;
  assert.equal(store.cancel("w", streamId), true);
  await tick();
  assert.equal(aborted, true);
  const r = (await store.poll("w", streamId, 0))!;
  assert.equal(r.done, true);
  assert.equal(r.chunks.length, 1);
});

test("ring drops oldest beyond bound; seq stays monotonic", async () => {
  const store = new StreamStore({ maxChunks: 3 });
  const { streamId } = store.start("w", async (write) => {
    for (let i = 0; i < 10; i++) write(`c${i}`);
    return { ok: true, status: 200, usage };
  })!;
  await tick();
  const r = (await store.poll("w", streamId, 0))!;
  assert.deepEqual(r.chunks.map((c) => c.seq), [8, 9, 10]);
  assert.equal(r.nextAfter, 10);
});

test("expires after done and enforces per-workspace limit", async () => {
  const store = new StreamStore({ expireMs: 20, maxPerWorkspace: 1 });
  const first = store.start("w", () => new Promise(() => undefined))!;
  assert.equal(store.start("w", async () => ({ ok: true, status: 200, usage })), undefined);
  assert.ok(store.start("w2", async () => ({ ok: true, status: 200, usage })));
  const { streamId } = store.start("w3", async () => ({ ok: true, status: 200, usage }))!;
  await tick();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(await store.poll("w3", streamId, 0), undefined);
  assert.ok(first);
});
