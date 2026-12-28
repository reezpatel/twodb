import assert from "node:assert/strict";
import test from "node:test";
import type { SessionInfo } from "@twodb/agent-chat/api";
import { HostError } from "@twodb/app-kit/lib";
import type { Line } from "../host.ts";
import { directories, mostUrgent, needsUser, noticeOf } from "./order.ts";
import { Worker } from "./worker.ts";
import { Wire } from "./wire.ts";

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, parent: null, agent: "decode", folder: "/p", title: id, status: "new", about: null, until: null, retrying: false, tag: null, created: 0, used: 0, last: 0, seen: 0, archived: false, queue: [], options: [], context: null, pokes: 0, next_poke: null, jobs: 0, ...over });

/** The other end of a line. `answer` gets each request. */
function fake(answer: (m: { id: number; method: string; params: any }, say: (o: object) => void) => void) {
  let message = (_: string) => {};
  let close = () => {};
  let over = false;
  const say = (o: object) => over || message(JSON.stringify({ jsonrpc: "2.0", ...o }));
  const sent: { id: number; method: string; params: any }[] = [];
  const line: Line = {
    send(t) {
      const m = JSON.parse(t);
      sent.push(m);
      queueMicrotask(() => answer(m, say));
    },
    close: () => cut(),
    onMessage: (f) => void (message = f),
    onClose: (f) => (over ? f() : void (close = f)),
  };
  const cut = () => {
    if (over) return;
    over = true;
    close();
  };
  return { line, sent, say, cut };
}
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));

test("replies find their call, in any order", async () => {
  const f = fake((m, say) => (m.method === "worker.info" ? setTimeout(() => say({ id: m.id, result: { name: "divine" } }), 5) : say({ id: m.id, error: { code: -32000, message: "Busy.", data: { code: "worker.folder_busy", data: { sessions: ["a"] } } } })));
  const w = new Wire(f.line);
  const info = w.call("worker.info", {});
  await assert.rejects(w.call("worker.checkpoint.restore", { folder: "/p", id: "1" }), (e: any) => e.code === "worker.folder_busy" && e.data.sessions[0] === "a");
  assert.equal((await info).name, "divine");
  const open = w.call("worker.info", {});
  f.cut();
  await assert.rejects(open, (e: any) => e.code === "offline");
  await assert.rejects(w.call("worker.info", {}), (e: any) => e.code === "offline");
});
test("a stream is cancelled at the worker, and late pieces are ignored", async () => {
  const f = fake(() => {});
  const w = new Wire(f.line);
  const stop = new AbortController();
  const got: unknown[] = [];
  const s = w.stream("worker.session.watch", {}, (p) => got.push(p), stop.signal);
  f.say({ method: "kernel.piece", params: { id: 1, piece: 1 } });
  stop.abort();
  await assert.rejects(s, (e: any) => e.code === "cancelled");
  f.say({ method: "kernel.piece", params: { id: 1, piece: 2 } });
  assert.deepEqual(got, [1]);
  assert.deepEqual(f.sent.at(-1), { jsonrpc: "2.0", method: "kernel.cancel", params: { id: 1 } });
});

test("a worker that goes away and comes back", async () => {
  let sessions = [session("a", { status: "working", last: 3 })];
  let up = true;
  let now: ReturnType<typeof fake> | undefined;
  let watch = 0;
  const w = new Worker({ id: "w", name: "divine", commands: true }, {
    openPage() {},
    async connect() {
      if (!up) throw new HostError("offline", "No.");
      now = fake((m, say) => {
        if (m.method === "worker.info") say({ id: m.id, result: { id: "w", name: "divine" } });
        else if (m.method === "worker.session.watch") {
          watch = m.id;
          say({ method: "kernel.piece", params: { id: m.id, piece: { kind: "all", sessions } } });
        } else if (m.method === "worker.session.open") say({ method: "kernel.piece", params: { id: m.id, piece: { kind: "ready" } } });
      });
      return now.line;
    },
  }, [2]);
  const told: string[] = [];
  w.onSession((s, before) => told.push(`${s.id} ${before?.status} ${s.status}`));
  // Asked before there is a connection: it waits.
  const pieces: unknown[] = [];
  const early = w.stream("worker.session.open", { session: "a" }, (p) => pieces.push(p), new AbortController().signal);
  await assert.rejects(w.call("worker.info", {}), (e: any) => e.code === "offline");
  w.start();
  await wait();
  assert.equal(w.now().link, "open");
  assert.deepEqual(pieces, [{ kind: "ready" }]);
  assert.deepEqual(told, []);
  now!.say({ method: "kernel.piece", params: { id: watch, piece: { kind: "changed", session: session("b") } } });
  assert.deepEqual(told, ["b undefined new"]);
  up = false;
  now!.cut();
  await assert.rejects(early, (e: any) => e.code === "offline");
  await wait();
  assert.equal(w.now().link, "lost");
  assert.equal(w.now().sessions.size, 2);
  sessions = [session("a", { status: "done", last: 5 })];
  up = true;
  await wait(30);
  assert.equal(w.now().link, "open");
  assert.deepEqual([...w.now().sessions.keys()], ["a"]);
  assert.deepEqual(told, ["b undefined new", "a working done"]);
  assert.equal(w.chat("a"), w.chat("a"));
  w.end();
  await wait();
  const before = now;
  await wait(20);
  assert.equal(now, before, "after the end it does not connect again");
});

test("a connection that died without a word", async () => {
  let lines = 0;
  let dead = false;
  const w = new Worker({ id: "w", name: "divine", commands: true }, {
    openPage() {},
    async connect() {
      lines++;
      return fake((m, say) => {
        if (dead) return;
        if (m.method === "worker.info") say({ id: m.id, result: { id: "w", name: "divine" } });
        else if (m.method === "worker.session.watch") say({ method: "kernel.piece", params: { id: m.id, piece: { kind: "all", sessions: [] } } });
      }).line;
    },
  }, [2], 20);
  w.start();
  await wait();
  w.look();
  await wait(40);
  assert.equal(lines, 1, "one that works is kept");
  dead = true;
  w.look();
  w.look();
  setTimeout(() => (dead = false), 5);
  await wait(60);
  assert.equal(lines, 2);
  assert.equal(w.now().link, "open");
  w.end();
});
test("coming back does not wait for the next try", async () => {
  let up = false;
  const w = new Worker({ id: "w", name: "divine", commands: true }, {
    openPage() {},
    async connect() {
      if (!up) throw new HostError("offline", "No.");
      return fake((m, say) => (m.method === "worker.info" ? say({ id: m.id, result: { id: "w" } }) : say({ method: "kernel.piece", params: { id: m.id, piece: { kind: "all", sessions: [] } } }))).line;
    },
  }, [60_000]);
  w.start();
  await wait();
  assert.equal(w.now().link, "lost");
  up = true;
  w.look();
  await wait();
  assert.equal(w.now().link, "open");
  w.end();
});

test("the order of the list", () => {
  const p = (s: SessionInfo, gone = false) => ({ worker: "w", session: s, gone });
  const all = [
    p(session("old", { status: "done", last: 2, seen: 2, used: 9 })),
    p(session("new", { status: "done", last: 2, seen: 1, used: 1 })),
    p(session("asks", { status: "waiting", used: 1 })),
    p(session("asks later", { status: "waiting", used: 2 })),
    p(session("child", { status: "waiting", parent: "asks" })),
    p(session("sleeps", { status: "sleeping" })),
    p(session("away", { status: "waiting", archived: true })),
  ];
  const other = [{ ...p(session("there", { used: 5 })), worker: "v" }, p(session("infra", { used: 20, folder: "/infra", status: "failed" }))];
  assert.deepEqual(directories([...all, ...other]).map((d) => [d.id, ...d.sessions.map((x) => x.session.id)]), [["w /infra", "infra"], ["w /p", "old", "asks later", "new", "asks", "sleeps"], ["v /p", "there"]]);
  // Those without a tag first, then by tag, and then the one used last.
  const tagged = (["done", "hold", null, "progress", "attention", "review", "progress"] as const).map((tag, i) => p(session(`${tag} ${i}`, { tag, used: 100 - i })));
  assert.deepEqual(directories(tagged)[0]!.sessions.map((x) => x.session.id), ["null 2", "attention 4", "progress 3", "progress 6", "review 5", "hold 1", "done 0"]);
  assert.equal(needsUser(all), 3);
  assert.equal(mostUrgent(all), "input");
  assert.equal(mostUrgent(all.slice(0, 2)), "unseen");
  assert.equal(mostUrgent([p(session("r", { status: "working", retrying: true })), p(session("w", { status: "working" }))]), "retrying");
  assert.equal(mostUrgent([]), undefined);
});
test("what the user is told", () => {
  const done = session("a", { status: "done", last: 5, seen: 2, about: null });
  assert.equal(noticeOf(done, { status: "working", last: 4 })?.text, "Is done");
  assert.equal(noticeOf({ ...done, seen: 5 }, { status: "working", last: 4 }), undefined);
  assert.equal(noticeOf({ ...done, title: "x" }, done), undefined);
  assert.equal(noticeOf({ ...done, parent: "p" }, { status: "working", last: 4 }), undefined);
  assert.equal(noticeOf(session("a", { status: "waiting", last: 7, about: "Which?" }), { status: "waiting", last: 5 })?.text, "Has a question: Which?");
});
