import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

export const ToolkitMigrations = Migrator.fromRecord({
  "0001_toolkit": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists mcp_server (
      id text primary key, workspace_id text not null, name text not null, url text not null,
      transport text not null default 'auto', headers_json text not null default '{}',
      enabled boolean not null default true,
      scope_mode text not null default 'all', scope_all boolean not null default true,
      scope_ids_json text not null default '[]', agent_ids_json text not null default '[]',
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists mcp_server_workspace_idx on mcp_server (workspace_id)`;
    yield* sql`create unique index if not exists mcp_server_workspace_name_idx on mcp_server (workspace_id, name)`;

    yield* sql`create table if not exists connector_instance (
      id text primary key, workspace_id text not null, template_id text not null, name text not null,
      config_json text not null default '{}',
      enabled boolean not null default true,
      scope_mode text not null default 'all', scope_all boolean not null default true,
      scope_ids_json text not null default '[]', agent_ids_json text not null default '[]',
      health_status text, health_error text, health_checked_at timestamptz,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists connector_instance_workspace_idx on connector_instance (workspace_id)`;
    yield* sql`create unique index if not exists connector_instance_workspace_name_idx on connector_instance (workspace_id, name)`;
    yield* sql`create index if not exists connector_instance_template_idx on connector_instance (workspace_id, template_id)`;

    yield* sql`create table if not exists event_queue (
      id text primary key, workspace_id text not null, instance_id text not null, name text not null,
      created_by text, created_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists event_queue_instance_idx on event_queue (instance_id, name)`;

    yield* sql`create table if not exists event_queue_item (
      id text primary key, queue_id text not null, workspace_id text not null,
      event text not null, payload_json text not null,
      status text not null default 'pending',
      created_at timestamptz not null default now(), delivered_at timestamptz,
      attempts integer not null default 0, lease_token text, lease_expires_at timestamptz
    )`;
    yield* sql`create index if not exists event_queue_item_queue_idx on event_queue_item (queue_id, created_at)`;
    yield* sql`create index if not exists event_queue_item_lease_idx on event_queue_item (queue_id, status, lease_expires_at, created_at)`;
    yield* sql`create unique index if not exists event_queue_item_lease_token_idx on event_queue_item (lease_token)`;

    yield* sql`create table if not exists broadcast (
      id text primary key, workspace_id text not null, instance_id text not null,
      event text not null, payload_json text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists broadcast_instance_idx on broadcast (instance_id, created_at)`;
    yield* sql`create index if not exists broadcast_event_idx on broadcast (workspace_id, event, created_at)`;

    yield* sql`create table if not exists connector_state (
      instance_id text primary key, workspace_id text not null,
      state_json text not null default '{}', updated_at timestamptz not null default now()
    )`;

    yield* sql`create table if not exists twodb_tool_access (
      workspace_id text not null, scope_type text not null, scope_id text not null,
      tools_json text not null default '[]', updated_at timestamptz not null default now(),
      primary key (workspace_id, scope_type, scope_id)
    )`;
  }),
  "0002_remove_browserless_reddit": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    // The browserless and reddit connectors were replaced by chrome-host. Drop their instances and per-instance rows.
    const gone = sql`select id from connector_instance where template_id in ('browserless', 'reddit')`;
    yield* sql`delete from event_queue_item where queue_id in (select id from event_queue where instance_id in (${gone}))`;
    yield* sql`delete from event_queue where instance_id in (${gone})`;
    yield* sql`delete from broadcast where instance_id in (${gone})`;
    yield* sql`delete from connector_state where instance_id in (${gone})`;
    yield* sql`delete from connector_instance where template_id in ('browserless', 'reddit')`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: ToolkitMigrations, table: "toolkit_migrations" });
}

