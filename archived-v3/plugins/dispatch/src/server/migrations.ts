import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

export const DispatchMigrations = Migrator.fromRecord({
  "0001_dispatch": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists runner (
      id text primary key, workspace_id text not null, name text not null,
      token_hash text not null unique, meta_json text not null default '{}',
      status text not null default 'offline',
      last_seen_at text, created_at text not null,
      unique (workspace_id, name)
    )`;
    yield* sql`create index if not exists runner_workspace_idx on runner (workspace_id, created_at)`;
    yield* sql`create table if not exists enrollment_token (
      id text primary key, workspace_id text not null, name text not null,
      token_hash text not null unique, enroll_count integer not null default 0,
      last_used_at text, expires_at text, created_at text not null
    )`;
    yield* sql`create index if not exists enrollment_workspace_idx on enrollment_token (workspace_id, created_at)`;
    yield* sql`create table if not exists job (
      id text primary key, workspace_id text not null, runner_id text not null,
      resource_id text, command text not null, status text not null default 'running',
      exit_code integer, started_at text not null, ended_at text
    )`;
    yield* sql`create index if not exists job_workspace_idx on job (workspace_id, started_at desc)`;
    yield* sql`create table if not exists job_log (
      seq bigint not null, job_id text not null references job(id) on delete cascade,
      stream text not null, line text not null, at text not null,
      primary key (job_id, seq)
    )`;
    yield* sql`create table if not exists exec_log (
      id text primary key, workspace_id text not null, runner_id text not null,
      resource_id text, command text not null, stream text not null,
      chunk text not null, at text not null
    )`;
    yield* sql`create index if not exists exec_workspace_idx on exec_log (workspace_id, at desc)`;
    yield* sql`create table if not exists call_event (
      call_id text not null, workspace_id text not null, seq bigint not null,
      kind text not null, stream text, chunk text, exit_code integer,
      error text, at text not null, primary key (call_id, seq)
    )`;
    yield* sql`create index if not exists call_workspace_idx on call_event (workspace_id, call_id, seq)`;
  }),
  "0002_call_sessions": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists call_session (
      id text primary key, workspace_id text not null, runner_id text not null,
      status text not null default 'running', created_at text not null, ended_at text
    )`;
    yield* sql`create index if not exists call_session_workspace_idx on call_session (workspace_id, id)`;
  }),
  "0003_remove_microvms": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`drop table if exists vm_archive`;
    yield* sql`drop table if exists microvm`;
    yield* sql`alter table runner drop column if exists kind`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: DispatchMigrations, table: "dispatch_migrations" });
}
