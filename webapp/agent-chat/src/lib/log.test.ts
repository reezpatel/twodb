import assert from "node:assert/strict";
import test from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import type { LogItem, OpenPiece, ToolCall } from "../api/worker.ts";
import { Log, openQuestion, Rows, type Shown } from "./log.ts";

const text = (of: string, text: string): LogItem => ({ type: "text", of, text });
const user = (t: string): LogItem => ({ type: "user", parts: [{ type: "text", text: t }], from: { from: "person", device: null } });
const tool = (call: string, state: ToolCall["state"]): LogItem => ({ type: "tool", call, state, title: call, kind: "execute", files: [], input: null, content: [] } as unknown as LogItem);
const entries = (from: number, ...items: LogItem[]) => items.map((item, i) => ({ n: from + i, at: 1, item }));
const view = (r: Rows) => r.rows.map((r) => (r.type === "text" ? `${r.text}${r.live ? "…" : ""}` : r.type === "tool" ? `${r.call.call}:${r.call.state}:${r.output}` : r.type));

test("live text is replaced by the final one, in the order of the log", () => {
  const r = new Rows();
  assert(r.add(entries(1, user("a"))));
  r.live("m1", false, "He");
  r.live("m1", false, "llo");
  assert.deepEqual(view(r), ["user", "Hello…"]);
  // Something else gets into the log first.
  assert(r.add(entries(2, tool("t", "running"))));
  r.live("t", false, "out");
  assert.deepEqual(view(r), ["user", "t:running:out", "Hello…"]);
  assert(r.add(entries(3, text("m1", "Hello you"))));
  assert.deepEqual(view(r), ["user", "t:running:out", "Hello you"]);
  r.live("m1", false, " late");
  r.live("t", false, "put");
  assert(r.add(entries(4, tool("t", "done"))));
  assert.deepEqual(view(r), ["user", "t:done:", "Hello you"]);
  r.live("m2", false, "x");
  r.live("m3", false, "y");
  r.void(["m2"]);
  r.live("m3", false, "z");
  assert.deepEqual(view(r).slice(3), ["yz…"]);
});
test("a changed plan is told where it happened, but not twice in a row", () => {
  const r = new Rows();
  const plan = (...done: boolean[]): LogItem => ({ type: "plan", steps: done.map((d, i) => ({ text: `${i}`, state: d ? "completed" : "pending" })) });
  assert(r.add(entries(1, user("a"), plan(false, false), plan(true, false))));
  r.live("m1", false, "x");
  assert(r.add(entries(4, plan(true, true), text("m1", "xy"), plan())));
  assert.deepEqual(r.rows.map((x) => (x.type === "plan" ? `${x.done} of ${x.of}` : x.type)), ["user", "1 of 2", "2 of 2", "text"]);
  assert.deepEqual(r.plan, []);
});
test("numbers count once, and a missing one is noticed", () => {
  const r = new Rows();
  assert(r.add(entries(5, text("a", "1"), text("b", "2"))));
  assert(r.add(entries(6, text("b", "2"), text("c", "3"))));
  assert.deepEqual(view(r), ["1", "2", "3"]);
  assert.equal(r.first, 5);
  assert(!r.add(entries(9, text("d", "4"))));
});
test("a question is open until it is answered or the turn ends", () => {
  const card = (question: string): LogItem => ({ type: "question", question, text: "", fields: [], url: null });
  const r = new Rows();
  r.add(entries(1, card("q1")));
  assert.equal(openQuestion(r.rows)?.card.question, "q1");
  r.add(entries(2, { type: "answered", question: "q1", answers: [], by: "Phone" }));
  assert.equal(openQuestion(r.rows), undefined);
  r.add(entries(3, card("q2"), { type: "end", status: "stopped", why: null }));
  assert.equal(openQuestion(r.rows), undefined);
  const q1 = r.rows[0];
  assert(q1?.type === "question" && q1.answered?.by === "Phone");
});
test("unknown items from a newer worker are left out", () => {
  const r = new Rows();
  assert(r.add(entries(1, { type: "hologram" } as unknown as LogItem, text("a", "1"))));
  assert.deepEqual(view(r), ["1"]);
});

/** A worker with a log, of which connections can be broken. */
function fake() {
  const log: LogItem[] = [];
  const calls: { after: number; most: number | undefined }[] = [];
  let now: { tell: (p: OpenPiece) => void; fail: (e: Error) => void; end: () => void } | undefined;
  const piece = (from: number): OpenPiece => ({ kind: "log", first: from, entries: entries(from, ...log.slice(from - 1)) });
  return {
    log,
    calls,
    add(item: LogItem) {
      log.push(item);
      now?.tell(piece(log.length));
    },
    live: (of: string, t: string) => now?.tell({ kind: "live", of, thinking: false, text: t }),
    cut: () => now?.fail(new HostError("offline", "Gone.")),
    end: () => now?.end(),
    skip: () => (log.push(text("skipped", "skipped")), log.length),
    open: (after: number, most: number | undefined, tell: (p: OpenPiece) => void, stop: AbortSignal) =>
      new Promise<void>((end, fail) => {
        calls.push({ after, most });
        now = { tell, fail, end };
        stop.addEventListener("abort", () => fail(new HostError("cancelled", "Stopped.")));
        const from = Math.max(after > log.length ? 0 : after, most === undefined ? 0 : log.length - most);
        if (from < log.length) tell(piece(from + 1));
        tell({ kind: "ready" });
      }),
  };
}
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const texts = (s: Shown) => s.rows.map((r) => (r.type === "text" ? r.text : r.type));

test("after a lost connection it goes on without a hole or a double", async () => {
  const f = fake();
  for (let i = 1; i <= 3; i++) f.log.push(text(`m${i}`, String(i)));
  const l = new Log(f, 1, [1]);
  const stop = l.watch(() => {});
  await wait();
  f.live("m4", "half");
  await wait();
  assert.deepEqual(texts(l.now()), ["1", "2", "3", "half"]);
  f.log.push(text("m4", "4"));
  f.cut();
  await wait();
  f.add(text("m5", "5"));
  await wait();
  assert.deepEqual(texts(l.now()), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(f.calls, [{ after: 0, most: 400 }, { after: 3, most: undefined }]);
  assert(!l.now().offline);
  stop();
});
test("a hole or another log is read again as a whole", async () => {
  const f = fake();
  f.log.push(text("a", "1"), text("b", "2"), text("c", "3"));
  const l = new Log(f, 1, [1]);
  const stop = l.watch(() => {});
  await wait();
  f.skip();
  f.add(text("d", "5"));
  await wait();
  assert.deepEqual(texts(l.now()), ["1", "2", "3", "skipped", "5"]);
  // The worker lost its data and began anew.
  f.log.splice(0, 5, text("z", "new"));
  f.cut();
  await wait();
  assert.deepEqual(texts(l.now()), ["new"]);
  stop();
});
test("older ones are loaded when they are wanted", async () => {
  const f = fake();
  for (let i = 1; i <= 1000; i++) f.log.push(text(`m${i}`, String(i)));
  const l = new Log(f, 1, [1]);
  const stop = l.watch(() => {});
  await wait();
  assert.equal(l.now().rows.length, 400);
  assert(l.now().older);
  l.more();
  await wait();
  assert.equal(l.now().rows.length, 1000);
  assert(!l.now().older);
  stop();
});
test("a deleted chat is not opened again", async () => {
  const f = fake();
  const l = new Log(f, 1, [1]);
  const stop = l.watch(() => {});
  await wait();
  f.end();
  await wait();
  assert(l.now().deleted);
  assert.equal(f.calls.length, 1);
  stop();
});
