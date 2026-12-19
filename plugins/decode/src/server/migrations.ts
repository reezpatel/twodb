import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/**
 * Decode schema (ported from apps/artisan db/schema.ts). Timestamps stay ISO text; `idx` columns are real
 * integers (legacy: a text idx sorted "0,1,10,11,…,2" and rebuilt history out of order). Collab tables arrive in 0002 (the Toodle collaborator integration).
 * `canvas` is a reference table (owner → Layer board id in `resource_id`, title); see 0002.
 */
export const DecodeMigrations = Migrator.fromRecord({
  "0001_decode": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists session (
      id text primary key, workspace_id text not null, space_id text not null,
      type text not null default 'directory', title text not null, runner text not null, directory text not null,
      directory_id text, model text not null, interactive boolean not null default true,
      agent_id text, parent_session_id text, adhoc_prompt text, depth integer not null default 0,
      plan_json text, thinking_level text, archived_at text, marker text, pr_url text, notes text,
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists session_workspace_idx on session (workspace_id, updated_at desc)`;
    yield* sql`create index if not exists session_parent_idx on session (parent_session_id)`;
    yield* sql`create table if not exists directory (
      id text primary key, workspace_id text not null, space_id text not null, runner text not null, path text not null,
      title text not null, default_model text, project_settings_json text not null default '{}',
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists directory_workspace_idx on directory (workspace_id, runner, path)`;
    yield* sql`create table if not exists thread (
      id text primary key, session_id text not null, idx integer not null, summary text,
      created_at text not null, closed_at text
    )`;
    yield* sql`create index if not exists thread_session_idx on thread (session_id, created_at)`;
    yield* sql`create table if not exists message (
      id text primary key, thread_id text not null, session_id text not null, idx integer not null,
      role text not null, content text not null, meta_json text not null default '{}', created_at text not null
    )`;
    yield* sql`create index if not exists message_thread_idx on message (thread_id, idx)`;
    yield* sql`create index if not exists message_session_idx on message (session_id, created_at)`;
    yield* sql`create table if not exists agent (
      id text primary key, workspace_id text not null, space_id text not null, space_ids_json text not null default '[]',
      type text not null, name text not null, description text not null default '', instruction text not null,
      model text, tools_json text not null default '[]', skill_tags_json text not null default '["default"]',
      tags_json text not null default '["default"]', runner text, directory text,
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists agent_workspace_idx on agent (workspace_id, created_at)`;
    yield* sql`create table if not exists skill (
      id text primary key, workspace_id text not null, space_id text, directory text,
      name text not null, description text not null, content text not null,
      tags_json text not null default '["default"]',
      scope_mode text not null default 'spaces', scope_all integer not null default 0, scope_ids_json text not null default '[]',
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists skill_workspace_idx on skill (workspace_id, name)`;
    yield* sql`create table if not exists canvas (
      id text primary key, workspace_id text not null, session_id text, agent_id text,
      type text not null, title text not null, markdown text not null default '', version integer not null default 1,
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists canvas_session_idx on canvas (workspace_id, session_id)`;
    yield* sql`create index if not exists canvas_agent_idx on canvas (workspace_id, agent_id)`;
    yield* sql`create table if not exists session_pr (
      id text primary key, workspace_id text not null, session_id text not null, url text not null, created_at text not null
    )`;
    yield* sql`create index if not exists session_pr_session_idx on session_pr (workspace_id, session_id)`;
    yield* sql`create table if not exists checkpoint (
      id text primary key, workspace_id text not null, session_id text not null, runner text not null, directory text not null,
      label text, ref text not null, commit_sha text not null, trigger text not null default 'manual', created_at text not null
    )`;
    yield* sql`create index if not exists checkpoint_session_idx on checkpoint (workspace_id, session_id, created_at)`;
    yield* sql`create table if not exists inspect_blob (
      session_id text not null, hash text not null, content text not null, last_used_at text not null,
      primary key (session_id, hash)
    )`;
    yield* sql`create index if not exists inspect_blob_used_idx on inspect_blob (last_used_at)`;
    yield* sql`create table if not exists inspect_round (
      id text primary key, session_id text not null, round integer not null, request_json text not null, created_at text not null
    )`;
    yield* sql`create index if not exists inspect_round_session_idx on inspect_round (session_id, created_at)`;
    yield* sql`create index if not exists inspect_round_created_idx on inspect_round (created_at)`;
    yield* sql`create table if not exists workspace_setting (
      workspace_id text not null, key text not null, value text not null, updated_at text not null,
      primary key (workspace_id, key)
    )`;
    yield* sql`create table if not exists memory (
      id text primary key, workspace_id text not null, level text not null, directory_id text, agent_id text, session_id text,
      title text not null, content text not null, created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists memory_workspace_idx on memory (workspace_id, level)`;
    yield* sql`create table if not exists session_usage (
      session_id text primary key, input_tokens integer not null default 0, output_tokens integer not null default 0,
      cached_tokens integer not null default 0, calls integer not null default 0, cost_usd double precision,
      updated_at text not null
    )`;
    yield* sql`create table if not exists headless_run (
      id text primary key, workspace_id text not null, session_id text not null, status text not null,
      output_json text, error_json text, metadata_json text not null, created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists headless_run_workspace_idx on headless_run (workspace_id, created_at)`;
  }),
  /** Canvas markdown moved to Layer doc boards: keep only the reference (`resource_id` = Layer board id). */
  "0002_canvas_layer": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table canvas add column if not exists resource_id text not null default ''`;
    yield* sql`alter table canvas drop column if exists markdown`;
    yield* sql`alter table canvas drop column if exists version`;
  }),
  // Collaborator integration with Toodle (see src/server/collab/). One task = one open conversation of an agent in a channel.
  "0003_collab": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists collab_task (
      id text primary key, workspace_id text not null, channel_id text not null, agent_id text not null, bot_id text not null,
      session_id text, epoch integer not null default 0, status text not null default 'open', work_note text,
      created_at text not null, updated_at text not null
    )`;
    yield* sql`create index if not exists collab_task_open_idx on collab_task (workspace_id, channel_id, agent_id, status)`;
    yield* sql`create table if not exists collab_run (
      run_id text primary key, event_id text not null, task_id text not null, workspace_id text not null, agent_id text not null,
      bot_id text not null, channel_id text not null, epoch integer not null default 0, state text not null default 'queued',
      session_id text, thread_id text, start_idx integer, checkpoint_ref text, checkpoint_sha text,
      payload_json text not null, trigger_message_id text, since_message_id text,
      status_message_id text not null, reply_message_id text, replied integer not null default 0, note text, deadline_at text not null,
      created_at text not null, started_at text, finished_at text
    )`;
    // The Toodle event id is the idempotency key: a redelivered event never starts a second run.
    yield* sql`create unique index if not exists collab_run_event_idx on collab_run (event_id)`;
    yield* sql`create index if not exists collab_run_task_idx on collab_run (task_id, run_id)`;
    yield* sql`create index if not exists collab_run_state_idx on collab_run (state)`;
  }),
  /** Per-agent auto-compaction thresholds (null = built-in default: context window minus 24k). */
  "0004_agent_compaction": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table agent add column if not exists compact_percent integer`;
    yield* sql`alter table agent add column if not exists compact_tokens integer`;
  }),
  /** Sidebar order + status: `last_user_at` = when the user last sent a message (the only thing that reorders the list),
   *  `last_reply_at` = when a run last finished, `last_viewed_at` = when the user last looked at the session (waiting = reply newer than view). */
  "0005_session_activity": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table session add column if not exists last_user_at text`;
    yield* sql`alter table session add column if not exists last_reply_at text`;
    yield* sql`alter table session add column if not exists last_viewed_at text`;
    // Existing sessions keep their current order and start out as "seen".
    yield* sql`update session set last_user_at = updated_at, last_viewed_at = ${new Date().toISOString()} where last_user_at is null`;
  }),
  /** MCP servers are managed by the Toolkit plugin; decode no longer stores its own. */
  "0006_drop_mcp_server": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`drop table if exists mcp_server`;
  }),
  /** Zia (one session per workspace). 0007 briefly made it one per Space; 0008 replaces that index. */
  "0007_zia_session_unique": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create unique index if not exists session_zia_workspace_idx on session (workspace_id) where type = 'zia'`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: DecodeMigrations, table: "decode_migrations" });
}
