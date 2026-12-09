import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, Redacted } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { DispatchRepository, DispatchRepositoryLive } from "./repository.js";
import { runMigrations } from "./migrations.js";

const url = process.env.DISPATCH_TEST_PG;
const schema = `it_dispatch_${randomBytes(4).toString("hex")}`;

test("disconnect persists terminal done without changing completed calls", { skip: !url }, async () => {
  const u = new URL(url!);
  const base = PgClient.layer({
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.slice(1),
    username: decodeURIComponent(u.username),
    password: u.password ? Redacted.make(decodeURIComponent(u.password)) : undefined,
    maxConnections: 1,
  } as never);
  const layer = Layer.provideMerge(DispatchRepositoryLive, base);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        yield* sql.unsafe(`create schema ${schema}`);
        yield* sql.unsafe(`set search_path to ${schema}`);
        yield* runMigrations();
        const repo = yield* DispatchRepository;
        yield* repo.createCall("w1", "r1", "active");
        yield* repo.appendCallEvent("w1", "r1", "active", { type: "output", stream: "stdout", chunk: "output" });
        yield* repo.createCall("w1", "r1", "finished");
        yield* repo.appendCallEvent("w1", "r1", "finished", { type: "done", exitCode: 0 });
        assert.deepEqual(yield* repo.failRunnerCalls("r1"), [{ id: "active" }]);
        const active = yield* repo.callEvents("w1", "active", 0);
        assert.equal(active.at(-1)?.type, "done");
        assert.equal(active.at(-1)?.error, "Runner disconnected");
        const finished = yield* repo.callEvents("w1", "finished", 0);
        assert.equal(finished.length, 1);
        assert.equal(finished[0].error, null);
        yield* sql.unsafe(`drop schema ${schema} cascade`);
      }).pipe(Effect.provide(layer)),
    ),
  );
});
