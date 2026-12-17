import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Client } from "pg";
import { PgClient } from "@effect/sql-pg";
import { Redacted } from "effect";
import { runMigrations } from "../migrations.js";

const enabled = process.env.TWODB_INTEGRATION === "true";

describe("board schema reset", { skip: !enabled }, () => {
  it("upgrades a recorded v1 migration, discards legacy data, and is idempotent", async () => {
    const connectionString = process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb";
    const admin = new Client({ connectionString });
    const schema = `it_tactick_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    await admin.connect();
    const scoped = new Client({ connectionString });
    const url = new URL(connectionString);
    const effectUrl = new URL(url);
    effectUrl.searchParams.set("options", `-c search_path=${schema}`);
    try {
      await admin.query(`create schema ${schema}`);
      await scoped.connect();
      await scoped.query(`set search_path to ${schema}`);
      await scoped.query(
        "create table tactick_migrations (migration_id integer primary key, created_at timestamptz not null default now(), name text not null)",
      );
      await scoped.query("insert into tactick_migrations (migration_id, name) values (1, 'tactick')");
      await scoped.query("create table project (id text primary key, legacy_data text)");
      await scoped.query("insert into project values ('old', 'must be discarded')");
      const layer = PgClient.layer({ url: Redacted.make(effectUrl.toString()), maxConnections: 1 });
      const run = Effect.scoped(runMigrations().pipe(Effect.provide(layer)) as Effect.Effect<unknown, never, never>);
      await Effect.runPromise(run);
      const migrations = await scoped.query("select migration_id from tactick_migrations order by migration_id");
      assert.deepEqual(
        migrations.rows.map((r) => Number(r.migration_id)),
        [1, 2, 3],
      );
      assert.equal((await scoped.query("select to_regclass('project') is not null as present")).rows[0].present, false);
      assert.equal((await scoped.query("select to_regclass('board') is not null as present")).rows[0].present, true);
      for (const table of ["space_default_board", "habit", "habit_log"]) assert.equal((await scoped.query(`select to_regclass('${table}') is not null as present`)).rows[0].present, true);
      assert.equal((await scoped.query("select mode from board limit 1")).rows.length, 0);
      await scoped.query("insert into board (id, workspace_id, space_id, prefix, name) values ('b1', 'w1', 's1', 'ENG', 'Engineering')");
      await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(layer)) as Effect.Effect<unknown, never, never>));
      assert.equal((await scoped.query("select count(*)::int as count from board")).rows[0].count, 1);
    } finally {
      if ((scoped as any)._connected) await scoped.end();
      await admin.query(`drop schema if exists ${schema} cascade`);
      await admin.end();
    }
  });
});
