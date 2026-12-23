import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// Kinetic schema (ported from apps/twoloop). The plugin role owns `plugin_kinetic` (search_path set by the
// console), so DDL is allowed. No data is migrated from the legacy app.
//
// workflow → workflow_version (immutable definition snapshots) → execution → node_execution.
// `poller_heartbeat` is the single-row table the trigger poller leases so only one process ticks.

export const KineticMigrations = Migrator.fromRecord({
  "0001_kinetic": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists workflow (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      description text,
      enabled boolean not null default true,
      draft_version integer not null default 1,
      published_version integer,
      input_schema_json text,
      output_schema_json text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists workflow_scope_idx on workflow (workspace_id, space_id)`;
    yield* sql`create index if not exists workflow_updated_idx on workflow (workspace_id, updated_at desc)`;

    yield* sql`create table if not exists workflow_version (
      id text primary key,
      workflow_id text not null references workflow(id) on delete cascade,
      workspace_id text not null,
      version integer not null,
      definition_json text not null,
      created_at timestamptz not null default now(),
      unique (workflow_id, version)
    )`;

    yield* sql`create table if not exists execution (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      workflow_id text not null,
      version integer not null,
      definition_json text not null,
      status text not null default 'queued',
      trigger_json text not null,
      input_json text not null,
      output_json text,
      error_json text,
      dedupe_key text,
      parent_execution_id text,
      parent_node_execution_id text,
      created_at timestamptz not null default now(),
      started_at timestamptz,
      finished_at timestamptz
    )`;
    yield* sql`create index if not exists execution_workflow_idx on execution (workspace_id, workflow_id, created_at desc)`;
    yield* sql`create index if not exists execution_status_idx on execution (workspace_id, status) where status in ('queued', 'running')`;
    yield* sql`create unique index if not exists execution_dedupe_idx on execution (workspace_id, dedupe_key) where dedupe_key is not null`;

    yield* sql`create table if not exists node_execution (
      id text primary key,
      workspace_id text not null,
      execution_id text not null references execution(id) on delete cascade,
      node_id text not null,
      node_key text not null,
      name text not null,
      type text not null,
      config_json text not null,
      status text not null,
      input_json text,
      output_json text,
      error_json text,
      logs_json text not null default '[]',
      external_json text not null default '{}',
      attempts integer not null default 0,
      max_attempts integer not null default 1,
      created_at timestamptz not null default now(),
      started_at timestamptz,
      finished_at timestamptz,
      unique (execution_id, node_id)
    )`;
    yield* sql`create index if not exists node_execution_execution_idx on node_execution (workspace_id, execution_id, created_at)`;

    yield* sql`create table if not exists poller_heartbeat (
      id integer primary key default 1 check (id = 1),
      workspace_id text,
      ticked_at timestamptz not null default now()
    )`;
    yield* sql`insert into poller_heartbeat (id) values (1) on conflict (id) do nothing`;
  }),

  "0002_folders": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists workflow_folder (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      parent_id text references workflow_folder(id) on delete cascade,
      name text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists workflow_folder_scope_idx on workflow_folder (workspace_id, space_id)`;
    yield* sql`alter table workflow add column if not exists folder_id text references workflow_folder(id) on delete set null`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: KineticMigrations, table: "kinetic_migrations" });
}
