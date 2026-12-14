import assert from "node:assert/strict";
import { test } from "node:test";
import { WorkspaceHub } from "./hub.js";
import { SessionRunner } from "./session-runner.js";
import { backoffMs, connectionForModel, isTransientStatus, parseSseChunk, createTworouteClient } from "../clients/tworoute.js";

const fakeSocket = () => {
  const sent: string[] = [];
  return { sent, readyState: 1, OPEN: 1, send: (s: string) => sent.push(s) } as any;
};

test("hub rooms: broadcast reaches only joined sockets, leave/drop remove them", () => {
  const hub = new WorkspaceHub();
  const a = fakeSocket();
  const b = fakeSocket();
  hub.join("w", "s1", a);
  hub.join("w", "s2", b);
  hub.broadcast("w", "s1", { type: "status", text: "x" });
  assert.equal(a.sent.length, 1);
  assert.equal(b.sent.length, 0);
  assert.deepEqual(JSON.parse(a.sent[0]), { sessionId: "s1", type: "status", text: "x" });
  assert.equal(hub.roomSize("w", "s1"), 1);
  hub.leave("w", "s1", a);
  assert.equal(hub.roomSize("w", "s1"), 0);
  hub.dropSocket("w", b);
  assert.equal(hub.roomSize("w", "s2"), 0);
});

test("runner tracks run_start/ask_user/done through the wrapped emitter and snapshots it", () => {
  const hub = new WorkspaceHub();
  const runner = new SessionRunner({ repo: {} as any, depsFor: () => ({ hub }) as any });
  const emit = runner.wrapEmit("w", "s1", { hub });
  assert.equal(runner.snapshot("s1").running, false);
  emit({ type: "run_start" });
  assert.equal(runner.snapshot("s1").running, true);
  emit({ type: "ask_user", askId: "a1", questions: [{ question: "?" }] });
  assert.equal(runner.snapshot("s1").ask?.askId, "a1");
  emit({ type: "ask_resolved" });
  assert.equal(runner.snapshot("s1").ask, null);
  emit({ type: "done", ok: true, message: "" });
  assert.equal(runner.snapshot("s1").running, false);
});

test("queue: list/remove/clear; abort with nothing running broadcasts done{stopped}", () => {
  const hub = new WorkspaceHub();
  const sock = fakeSocket();
  hub.join("w", "s1", sock);
  const runner = new SessionRunner({ repo: {} as any, depsFor: () => ({ hub }) as any });
  (runner as any).runtime("s1").queue.push({ id: "q1", content: "hi" }, { id: "q2", content: "yo" });
  assert.equal(runner.listQueue("s1").length, 2);
  assert.equal(runner.removeQueued("s1", "q1"), true);
  assert.equal(runner.removeQueued("s1", "nope"), false);
  assert.equal(runner.abort("w", "s1"), false);
  assert.equal(runner.listQueue("s1").length, 0);
  assert.deepEqual(JSON.parse(sock.sent.at(-1)), { sessionId: "s1", type: "done", ok: false, message: "stopped" });
});

test("tworoute: SSE parsing, backoff and connection matching", () => {
  const out = parseSseChunk(
    'data: {"choices":[{"delta":{"content":"hi"}}],"usage":{"prompt_tokens":3,"prompt_tokens_details":{"cached_tokens":1}}}\n\ndata: [DONE]\n\n',
  );
  assert.equal(out.length, 2);
  assert.equal((out[0] as any).delta.content, "hi");
  assert.equal((out[0] as any).usage.cached_tokens, 1);
  assert.equal(out[1], "done");
  assert.equal(backoffMs(0, 5), 5000);
  assert.equal(backoffMs(10, 100), 30_000);
  assert.ok(isTransientStatus(429) && isTransientStatus(503) && !isTransientStatus(501) && !isTransientStatus(400));
  assert.equal(connectionForModel("openai/gpt-5", [{ id: "c1", name: "openai", provider: "openai" }]), "c1");
});

test("tworoute streamChat: polls start/poll into chunks, retries a transient upstream error, abort cancels", async () => {
  let starts = 0;
  const calls: string[] = [];
  const bridge = async (_t: string, method: string, payload: any) => {
    calls.push(method);
    if (method === "completions.start") {
      starts++;
      return { streamId: `s${starts}` };
    }
    if (method === "completions.poll") {
      if (payload.streamId === "s1") return { chunks: [], nextAfter: 0, done: true, error: { status: 503, message: "busy" } };
      return {
        chunks: [
          { seq: 1, data: 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n' },
          { seq: 2, data: "data: [DONE]\n\n" },
        ],
        nextAfter: 2,
        done: true,
      };
    }
    return { ok: true };
  };
  const client = createTworouteClient(bridge, "t");
  const retries: number[] = [];
  const got: string[] = [];
  for await (const c of client.streamChat({ model: "a/b", messages: [], onRetry: (i) => retries.push(i.attempt), sleepFn: async () => {} }))
    got.push(c.delta?.content ?? "");
  assert.deepEqual(got, ["ok"]);
  assert.deepEqual(retries, [1]);
  assert.equal(starts, 2);

  const ctrl = new AbortController();
  const slow = createTworouteClient(async (_t, method) => {
    if (method === "completions.start") return { streamId: "x" };
    if (method === "completions.poll") {
      ctrl.abort(new Error("stop"));
      return { chunks: [], nextAfter: 0, done: false };
    }
    return {};
  });
  await assert.rejects(async () => {
    for await (const _ of slow.streamChat({ model: "a/b", messages: [], signal: ctrl.signal })) void _;
  }, /stop/);
});

test("invalid completion input fails immediately instead of becoming a provider retry loop", async () => {
  let attempts = 0;
  const client = createTworouteClient(async () => {
    attempts++;
    throw Object.assign(new Error("two-router.completions.start failed: Invalid Two Router input"), { code: "invalid_input" });
  }, "invalid-input");
  await assert.rejects(async () => {
    for await (const _ of client.streamChat({ model: "a/b", messages: [{ role: "user", content: "hi" }], sleepFn: async () => {} })) void _;
  }, /Invalid Two Router input/);
  assert.equal(attempts, 1);
});

test("compaction holds the session: queued messages wait for it and dispatch after it ends", async () => {
  const hub = new WorkspaceHub();
  const sock = fakeSocket();
  hub.join("w", "s1", sock);
  const drained: string[] = [];
  const runner = new SessionRunner({ repo: {} as any, depsFor: () => ({ hub }) as any });
  // Nothing running, but compacting: a message must queue, not start a run.
  (runner as any).drain = async () => drained.push("drain");
  runner.setCompacting("w", "s1", true);
  assert.equal(runner.isIdle("s1"), false);
  const res = await runner.enqueue("w", "s1", "typed during compaction");
  assert.deepEqual(res, { queued: true });
  assert.equal(drained.length, 0);
  assert.equal(runner.listQueue("s1").length, 1);
  assert.equal(runner.isCompacting("s1"), true);
  // Every viewer is told, not just the tab that started it.
  const frames = sock.sent.map((s: string) => JSON.parse(s));
  assert.ok(frames.some((f: any) => f.type === "compacting" && f.compacting === true));
  // End of the compaction drains the queue.
  runner.setCompacting("w", "s1", false);
  await new Promise((r) => setImmediate(r));
  assert.equal(drained.length, 1);
  assert.equal(runner.isCompacting("s1"), false);
});

test("a compaction survives a viewer leaving: snapshot reports it to the next joiner", () => {
  const hub = new WorkspaceHub();
  const runner = new SessionRunner({ repo: {} as any, depsFor: () => ({ hub }) as any });
  runner.setCompacting("w", "s1", true);
  assert.equal(runner.snapshot("s1").compacting, true);
  // Rejoining (a client that switched session and came back) sees it in the state frame.
  const sock = fakeSocket();
  hub.join("w", "s1", sock);
  const state = { sessionId: "s1", type: "state", ...runner.snapshot("s1") };
  assert.equal(state.compacting, true);
  assert.equal(runner.snapshot("other").compacting, false);
});

test("abort clears the compaction flag and 'send now' never interrupts a compaction", async () => {
  const hub = new WorkspaceHub();
  const runner = new SessionRunner({ repo: {} as any, depsFor: () => ({ hub }) as any });
  const drained: string[] = [];
  (runner as any).drain = async () => drained.push("drain");
  runner.setCompacting("w", "s1", true);
  await runner.enqueue("w", "s1", "queued");
  await runner.sendNow("w", "s1");
  assert.equal(drained.length, 0, "compaction is not aborted by send-now");
  runner.abort("w", "s1");
  assert.equal(runner.isCompacting("s1"), false);
});
