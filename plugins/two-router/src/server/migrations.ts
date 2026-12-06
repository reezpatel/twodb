import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/**
 * Fresh schema (no data migration from the legacy `tworoute` app). Timestamps are
 * ISO-8601 text, like the other plugins, so lexical comparison equals time order.
 */
export const RouterMigrations = Migrator.fromRecord({
  "0001_router": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists llm_connection (
      id text primary key, workspace_id text not null, name text not null,
      provider text not null, base_url text not null, api_key text not null,
      default_model text, config text, created_at text not null,
      unique (workspace_id, name)
    )`;
    yield* sql`create index if not exists llm_connection_workspace_idx on llm_connection (workspace_id, created_at)`;
    yield* sql`create table if not exists llm_connection_space (
      connection_id text not null references llm_connection(id) on delete cascade,
      space_id text not null, primary key (connection_id, space_id)
    )`;
    yield* sql`create index if not exists llm_connection_space_space_idx on llm_connection_space (space_id)`;
    // usage_log.connection_id is a soft reference: deleting a connection keeps its usage history.
    yield* sql`create table if not exists usage_log (
      id text primary key, connection_id text not null, workspace_id text not null,
      model text not null, status text not null, input_tokens integer, output_tokens integer,
      latency_ms integer not null, tool_name text, created_at text not null
    )`;
    yield* sql`create index if not exists usage_log_workspace_idx on usage_log (workspace_id, created_at)`;
    yield* sql`create index if not exists usage_log_connection_idx on usage_log (connection_id, created_at)`;
    yield* sql`create table if not exists llm_quota (
      id text primary key, workspace_id text not null,
      connection_id text not null references llm_connection(id) on delete cascade,
      quota_type text not null, group_name text not null, unit text not null,
      quota_total double precision, quota_used double precision not null,
      captured_at text not null, reset_at text,
      unique (connection_id, quota_type, group_name)
    )`;
    yield* sql`create index if not exists llm_quota_workspace_idx on llm_quota (workspace_id)`;
    yield* sql`create table if not exists llm_model (
      id text primary key,
      connection_id text not null references llm_connection(id) on delete cascade,
      model_id text not null, display_name text, context_window integer,
      thinking boolean not null default false, input text not null default '[]',
      thinking_level text not null default '[]', temperature boolean not null default false,
      limit_context integer, limit_input integer, limit_output integer,
      cost_input double precision, cost_output double precision, cost_cache_read double precision,
      output text not null default '[]', created_at text not null,
      unique (connection_id, model_id)
    )`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: RouterMigrations, table: "two_router_migrations" });
}
