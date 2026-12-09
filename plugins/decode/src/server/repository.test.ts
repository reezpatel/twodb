// Integration test against a real PostgreSQL: DECODE_TEST_PG=postgres://user@host:port/db tsx --test src/server/repository.test.ts
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, Redacted } from "effect";
import { CurrentInvocation, PluginDatabase } from "@twodb/plugin-sdk/server";
import { crudHandlers } from "./handlers/index.js";
import { runMigrations } from "./migrations.js";
import { DecodeRepository, DecodeRepositoryLive } from "./repository.js";

const url = process.env.DECODE_TEST_PG;
const schema = `it_decode_${randomBytes(4).toString("hex")}`;

const invocation = (workspaceId: string) => ({ actor: { kind: "user", userId: "u1", workspaceId, spaceFilter: { kind: "selected", ids: ["sp1"] } } }) as never;

test("decode repository + CRUD handlers", { skip: !url }, async () => {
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
  } as never);
  const db = base as Layer.Layer<PgClient.PgClient, never, never>;
  const layer = Layer.provideMerge(DecodeRepositoryLive, db);

  const program = Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql.unsafe(`create schema ${schema}`);
    yield* sql.unsafe(`set search_path to ${schema}`);
    yield* runMigrations();
    const repo = yield* DecodeRepository;
    const call = (method: string, input: unknown, ws = "w1") =>
      crudHandlers[method]!(input).pipe(
        Effect.provideService(CurrentInvocation, invocation(ws)),
        Effect.provideService(DecodeRepository, repo),
      ) as Effect.Effect<any, any>;

    const s = yield* repo.createSession({ workspaceId: "w1", spaceId: "sp1", title: "t", runner: "r", directory: "/d", model: "c/m" });
    const th = yield* repo.currentThread(s.id);
    assert.equal(th?.idx, 0);
    for (let i = 0; i < 12; i++) yield* repo.addMessage({ threadId: th!.id, sessionId: s.id, role: i % 2 ? "assistant" : "user", content: `m${i}` });
    const msgs = yield* repo.listThreadMessages(th!.id);
    assert.deepEqual(
      msgs.map((m) => m.idx),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    ); // numeric idx ordering

    const got = yield* call("sessions.get", { id: s.id });
    assert.equal(got.title, "t");
    assert.equal(got.running, false);
    assert.equal(got.messages.length > 0, true);
    assert.equal((yield* call("sessions.list", {})).length, 1);
    assert.equal((yield* call("sessions.list", {}, "w2")).length, 0); // workspace scoped
    assert.equal((yield* Effect.either(call("sessions.get", { id: s.id }, "w2")))._tag, "Left");

    const upd = yield* call("sessions.update", {
      id: s.id,
      title: "x",
      marker: "ip",
      prUrl: "https://github.com/a/b/pull/3",
      plan: [{ description: "d", status: "pending" }],
    });
    assert.equal(upd.title, "x");
    assert.equal(upd.marker, "ip");
    assert.equal((yield* call("sessions.prs.list", { id: s.id })).prs.length, 1);
    const bad = yield* Effect.flip(call("sessions.update", { id: s.id, marker: "zz" }));
    assert.equal(bad.code, "invalid_input");

    // agents / settings
    const a = yield* call("agents.create", { name: "P", type: "persona" });
    assert.deepEqual(a.spaceIds, ["sp1"]);
    const list = yield* call("agents.list", {});
    assert.equal(
      list.some((x: any) => x.id === a.id),
      true,
    );
    assert.deepEqual(yield* call("settings.awayMode.set", { away: true }), { away: true });
    assert.deepEqual(yield* call("settings.awayMode.get", {}), { away: true });

    // skills / mcp / memories / directories
    const sk = yield* call("skills.create", { name: "k", scope: { mode: "global" } });
    assert.equal(sk.content, "");
    assert.equal((yield* call("skills.list", { sessionId: s.id, content: "1" })).length, 1);
    const m = yield* call("mcp.create", { name: "srv", url: "https://x.io/mcp" });
    assert.equal(m.enabled, true);
    assert.equal((yield* Effect.flip(call("mcp.create", { name: "SRV", url: "https://x.io/mcp" }))).code, "conflict");
    const imp = yield* call("mcp.import.create", { json: { mcpServers: { srv: { url: "https://a.b" }, two: { url: "https://c.d" } } } });
    assert.deepEqual([imp.conflicts, imp.created.length], [["srv"], 1]);
    const mem = yield* call("memories.create", { level: "session", sessionId: s.id, title: "T", content: "c" });
    assert.equal(mem.sessionId, s.id);
    assert.equal((yield* call("memories.list", { sessionId: s.id })).length, 1);
    const dir = yield* call("directories.create", { runner: "r", path: "/d" });
    assert.deepEqual(
      yield* call("directories.create", { runner: "r", path: "/d" }),
      dir,
      "existing registration resumes setup instead of blocking the default session",
    );
    assert.equal((yield* repo.listDirectories("w1")).length, 1);
    const dirs = yield* call("directories.list", {});
    assert.equal(dirs[0].id, dir.id);

    // inspector + usage + canvas + checkpoints
    const rid = yield* repo.saveInspectRound({ sessionId: s.id, round: 1, messages: [{ role: "user", content: "hi" }], toolsJson: "[]" });
    const snap = yield* call("sessions.inspect.get", { id: s.id, inspectId: rid });
    assert.equal(snap.messages[0].content, "hi");
    yield* repo.incrementUsage(s.id, { inputTokens: 1, outputTokens: 2, cachedTokens: 0, costUsd: null });
    yield* repo.incrementUsage(s.id, { inputTokens: 1, outputTokens: 2, cachedTokens: 0, costUsd: 0.5 });
    const u = yield* repo.getUsage(s.id);
    assert.deepEqual([u?.input_tokens, u?.calls, u?.cost_usd], [2, 2, 0.5]);
    const cv = yield* repo.createCanvas({ workspaceId: "w1", sessionId: s.id, type: "doc", title: "doc", resourceId: "board-1" });
    const cvs = yield* repo.listCanvases("w1", { sessionId: s.id });
    assert.deepEqual([cvs[0]!.id, cvs[0]!.resource_id], [cv.id, "board-1"]);
    yield* repo.addCheckpoint({ workspaceId: "w1", sessionId: s.id, runner: "r", directory: "/d", label: null, ref: "refs/x", commitSha: "a".repeat(40) });
    assert.equal((yield* call("sessions.checkpoints.list", { id: s.id })).length, 1);

    // tail pagination + unsend
    const tail = yield* repo.listSessionMessagesTail(s.id, 2);
    assert.equal(tail.hasMore, true);
    assert.equal(yield* repo.deleteMessagesFrom(s.id, msgs[10]!.id), 2);

    // delete cascades
    assert.deepEqual(yield* call("sessions.delete", { id: s.id }), { ok: true });
    assert.equal((yield* repo.listCheckpoints("w1", s.id)).length, 0);
    assert.equal((yield* repo.listCanvases("w1", { sessionId: s.id })).length, 0);
    yield* sql.unsafe(`drop schema ${schema} cascade`);
  });

  // search_path is per-connection: pin a single connection by using maxConnections 1 equivalent via options.
  await Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(layer))) as Effect.Effect<void, unknown, never>);
});
