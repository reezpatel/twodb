// Integration test against a real PostgreSQL: DECODE_TEST_PG=postgres://user@host:port/db tsx --test src/server/collab/service.test.ts
// Toodle, dispatch and the model loop are faked; everything else (repo, migrations, task/run lifecycle) is real.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, Redacted } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { runMigrations } from "../migrations.js";
import { DecodeRepository, DecodeRepositoryLive } from "../repository.js";
import { promiseRepo } from "../runtime/repo.js";
import { makeCollabRepo } from "./repo.js";
import { createCollabService, promiseCollabRepo, runnable } from "./service.js";
import { BUTTON_CANCEL, BUTTON_ROLLBACK, type CollabEvent } from "./types.js";
import { statusContent } from "./status.js";
import { buildFrame } from "./frame.js";
import { hasInteractive } from "./tools.js";

const url = process.env.DECODE_TEST_PG;
const schema = `it_collab_${randomBytes(4).toString("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(15);
  }
  throw new Error("timeout");
};

test("collab helpers: status blocks, interactive detection, frame", () => {
  const working = statusContent("r1", "working", "running bash");
  assert.match(JSON.stringify(working.blocks), new RegExp(`${BUTTON_CANCEL}r1`));
  const stopped = statusContent("r1", "stopped");
  assert.match(JSON.stringify(stopped.blocks), new RegExp(`${BUTTON_ROLLBACK}r1:files`));
  assert.equal(JSON.stringify(statusContent("r1", "done").blocks).includes("actions"), false);
  assert.equal(hasInteractive([{ type: "actions" }]), true);
  assert.equal(hasInteractive([{ type: "image" }]), false);
  assert.equal(runnable({ type: "collaborator", runner: "r", directory: "/d" }), true);
  assert.equal(runnable({ type: "collaborator", runner: null, directory: "/d" }), false);
  const frame = buildFrame(
    {
      workspaceId: "w",
      eventId: "e",
      runId: "r",
      taskId: "t",
      epoch: 0,
      statusMessageId: "s",
      botId: "b",
      agentId: "a",
      channelId: "c",
      mode: "direct",
      trigger: { type: "message", messageId: "m2" },
      snapshot: [
        { id: "m1", author: { id: "u", type: "user", name: "Ann" }, at: "2025-01-01T10:00:00Z", text: "hi" },
        { id: "m2", author: { id: "u", type: "user", name: "Ann" }, at: "2025-01-01T10:01:00Z", text: "fix it" },
      ],
      participants: [
        { id: "u", type: "user", name: "Ann" },
        { id: "b", type: "bot", name: "coder" },
      ],
      sinceMessageId: "m1",
      priorWorkNote: null,
      deadlineAt: "x",
    },
    { resumed: true, supersededTriggers: [] },
  );
  assert.match(frame, /Ann: fix it/);
  assert.equal(frame.includes("hi\n"), false); // resumed: only what is new since the last run
});

test("collab service: run lifecycle, idempotency, cancel, rollback", { skip: !url }, async () => {
  const u = new URL(url!);
  const base = PgClient.layer({
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.slice(1),
    username: decodeURIComponent(u.username),
    password: u.password ? Redacted.make(decodeURIComponent(u.password)) : undefined,
    maxConnections: 1,
    transformQueryNames: undefined,
    onConnect: undefined,
  } as never) as Layer.Layer<PgClient.PgClient, never, never>;
  const layer = Layer.provideMerge(DecodeRepositoryLive, base);

  const program = Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql.unsafe(`create schema ${schema}`);
    yield* sql.unsafe(`set search_path to ${schema}`);
    yield* runMigrations();
    const erepo = yield* DecodeRepository;
    const ecollab = yield* makeCollabRepo;
    const repo = promiseRepo(erepo);
    const collab = promiseCollabRepo(ecollab);

    // -- fakes ---------------------------------------------------------------------------------------------
    const posted: Array<{ id: string; botId: string; channelId: string; text?: string; blocks?: any[] | null }> = [];
    const edits: Array<{ id: string; text?: string; blocks?: any[] | null }> = [];
    const hidden: Array<{ fromMessageId: string }> = [];
    const synced: any[] = [];
    const toodle = {
      syncBot: async (i: any) => (synced.push(i), { id: "bot1", created: true, enabled: i.enabled }),
      post: async (i: any) => (posted.some((p) => p.id === i.id) || posted.push(i), { id: i.id, channelId: i.channelId, text: i.text ?? "" }),
      edit: async (i: any) => (edits.push(i), { id: i.id, channelId: "c", text: i.text ?? "" }),
      hide: async (i: any) => (hidden.push(i), { hidden: 1 }),
      format: async () => ({ version: "1", guide: "g", schema: {} }),
    };
    const dispatch = { exec: async () => ({ stdout: "", stderr: "", exitCode: 14 }) };
    const deps = { hub: { broadcast: () => undefined }, dispatch } as any;
    let behavior: "reply" | "hang" | "silent" = "reply";
    let loops = 0;
    const runLoop = (async (opts: any) => {
      loops++;
      const thread = await repo.currentThread(opts.session.id);
      await repo.addMessage({ threadId: thread!.id, sessionId: opts.session.id, role: "user", content: opts.userMessage });
      opts.emitOverride?.({ type: "tool_start", id: "t", name: "bash", args: {} });
      const send = opts.hooks.extraTools.find((t: any) => t.name === "send_reply");
      if (behavior === "reply") {
        const out = await send.execute({ markdown: "done it", is_completed: false, work_note: "note" }, {});
        assert.match(out, /Reply delivered/);
        const bad = await send.execute({ markdown: "again", is_completed: false }, {});
        assert.match(bad, /already replied/);
      } else if (behavior === "hang") {
        // Wait for abort (cancel) — the real loop observes the session's AbortController.
        await new Promise<void>((resolve) => {
          const { abortSession: _unused } = {} as never;
          void _unused;
          (globalThis as any).__release = resolve;
        });
      }
    }) as any;

    // abortSession is module-global in the real loop; for the fake, cancel releases the hanging loop.
    const agentsRepo = repo;
    const svc = createCollabService({
      repo: agentsRepo,
      collab,
      depsFor: () => deps,
      toodleFor: () => toodle as any,
      log: { info() {}, warn() {}, error: (o: any) => console.error(o) },
      runLoop,
      progressEveryMs: 5,
    });

    const agent = yield* erepo.createAgent({
      workspaceId: "w1",
      spaceId: "sp1",
      type: "collaborator",
      name: "coder",
      instruction: "",
      model: "c/m",
      runner: "r",
      directory: "/d",
    });
    const unrunnable = yield* erepo.createAgent({ workspaceId: "w1", spaceId: "sp1", type: "collaborator", name: "nodir", instruction: "" });
    // bot sync semantics
    yield* Effect.promise(() =>
      svc.syncAgent({ id: agent.id, workspace_id: "w1", type: "collaborator", name: "coder", description: "", runner: "r", directory: "/d" }),
    );
    yield* Effect.promise(() =>
      svc.syncAgent({ id: unrunnable.id, workspace_id: "w1", type: "collaborator", name: "nodir", description: "", runner: null, directory: null }),
    );
    yield* Effect.promise(() => svc.syncAgent({ id: "x", workspace_id: "w1", type: "persona", name: "p", description: "", runner: null, directory: null }));
    assert.deepEqual(
      synced.map((s) => s.enabled),
      [true, false],
    ); // personas never become bots

    const ev = (n: number, extra: Partial<CollabEvent> = {}): CollabEvent => ({
      eventId: `ev${n}`,
      kind: "message",
      botId: "bot1",
      agentId: agent.id,
      channelId: "ch1",
      mode: "direct",
      trigger: { type: "message", messageId: `m${n}` },
      snapshot: [{ id: `m${n}`, author: { id: "u1", type: "user", name: "Ann" }, at: new Date().toISOString(), text: `msg ${n}` }],
      participants: [{ id: "u1", type: "user", name: "Ann" }],
      ...extra,
    });

    // -- run 1: reply + status lifecycle --------------------------------------------------------------------
    const r1 = yield* Effect.promise(() => svc.receive("w1", ev(1)));
    assert.equal(r1.duplicate, undefined);
    // At-most-once: the same event again (Toodle redelivery) starts nothing.
    assert.equal((yield* Effect.promise(() => svc.receive("w1", ev(1)))).duplicate, true);
    yield* Effect.promise(() => until(async () => (await collab.getRun(r1.runId!))?.state === "done"));
    assert.equal(loops, 1);
    assert.equal(posted.length, 2); // status line + the reply
    assert.match(JSON.stringify(posted[0]!.blocks), /decode:cancel:/); // Working… + Stop
    assert.equal(posted[1]!.text, "done it");
    yield* Effect.promise(() => until(() => edits.some((e) => /Finished/.test(e.text ?? ""))));
    assert.equal(
      edits.at(-1)!.blocks!.some((b: any) => b.type === "actions"),
      false,
    ); // Stop button removed when done
    const run1 = (yield* Effect.promise(() => collab.getRun(r1.runId!)))!;
    assert.equal(run1.replied, 1);
    const task = (yield* Effect.promise(() => collab.getTask(run1.task_id)))!;
    assert.equal(task.work_note, "note");
    assert.equal(task.status, "open");
    assert.notEqual(task.session_id, null);

    // -- run 2 resumes the same session (same task), run is recorded with a rewind point ---------------------
    const r2 = yield* Effect.promise(() => svc.receive("w1", ev(2)));
    yield* Effect.promise(() => until(async () => (await collab.getRun(r2.runId!))?.state === "done"));
    const run2 = (yield* Effect.promise(() => collab.getRun(r2.runId!)))!;
    assert.equal(run2.task_id, run1.task_id);
    assert.equal(run2.session_id, run1.session_id);
    assert.equal(run2.start_idx, 1); // run 1 left one message in the thread
    assert.equal(run2.since_message_id, "m1");

    // -- run 3: cancel while running -------------------------------------------------------------------------
    behavior = "hang";
    const r3 = yield* Effect.promise(() => svc.receive("w1", ev(3)));
    yield* Effect.promise(() => until(async () => (await collab.getRun(r3.runId!))?.state === "running"));
    // A Stop-button click arrives as an action event: handled without starting a run of its own.
    const stopRes = yield* Effect.promise(() =>
      svc.receive("w1", ev(4, { kind: "action", trigger: { type: "action", messageId: "s", actionId: `${BUTTON_CANCEL}${r3.runId}`, value: null } })),
    );
    assert.equal(stopRes.ignored, "cancel");
    assert.equal(loops, 3);
    (globalThis as any).__release(); // the real loop returns when aborted
    yield* Effect.promise(() => until(async () => (await collab.getRun(r3.runId!))?.state === "cancelled"));
    yield* Effect.promise(() => until(() => edits.some((e) => /Stopped/.test(e.text ?? ""))));
    assert.match(JSON.stringify(edits.at(-1)!.blocks), /decode:rollback:/); // stopped → rollback buttons offered

    // -- failure (no reply) → visible failure message, never silence -----------------------------------------
    behavior = "silent";
    const before = posted.length;
    const r5 = yield* Effect.promise(() => svc.receive("w1", ev(5)));
    yield* Effect.promise(() => until(async () => (await collab.getRun(r5.runId!))?.state === "failed"));
    yield* Effect.promise(() => until(() => posted.length > before + 1));
    assert.match(posted.at(-1)!.text ?? "", /couldn't finish/);

    // -- rollback from run 2: chat hidden, session rewound, runs flagged ------------------------------------
    const thread = (yield* Effect.promise(() => repo.currentThread(run1.session_id!)))!;
    assert.equal((yield* erepo.listThreadMessages(thread.id)).length >= 3, true);
    const rb = yield* Effect.promise(() => svc.rollbackFromRun("w1", r2.runId!, false));
    assert.equal(rb.runs >= 3, true);
    assert.deepEqual(hidden.at(-1), { botId: "bot1", channelId: "ch1", fromMessageId: "m2" });
    const after = yield* erepo.listThreadMessages(thread.id);
    assert.equal(after.length, 1); // only run 1's frame survives
    assert.equal((yield* Effect.promise(() => collab.getRun(r2.runId!)))!.state, "rolled_back");
    assert.equal((yield* Effect.promise(() => collab.getRun(r1.runId!)))!.state, "done");
    assert.equal((yield* Effect.promise(() => collab.getTask(run1.task_id)))!.epoch, 1);

    // -- recover(): a run left 'running' by a dead process is failed visibly, never replayed ----------------
    const orphanPayload = { ...JSON.parse(run1.payload_json), runId: "orphan", eventId: "evx", statusMessageId: "sx" };
    yield* Effect.promise(() => collab.insertRun(orphanPayload));
    yield* Effect.promise(() => collab.patchRun("orphan", { state: "running" }));
    const loopsBefore = loops;
    assert.equal(yield* Effect.promise(() => svc.recover()), 1);
    assert.equal((yield* Effect.promise(() => collab.getRun("orphan")))!.state, "failed");
    assert.equal(loops, loopsBefore);

    yield* sql.unsafe(`drop schema ${schema} cascade`);
  });

  await Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(layer))) as Effect.Effect<void, unknown, never>);
});
