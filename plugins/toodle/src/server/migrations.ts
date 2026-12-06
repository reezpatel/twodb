import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/**
 * Toodle schema (fresh — no data migration from apps/twochat). The plugin role
 * owns `plugin_toodle` (search_path set by the console), so DDL is allowed.
 *
 * Actor model: humans are `user_id`, agents are `bot_id` rows in `bot` (the
 * workspace-local registry of machine participants). Channels: `kind` ∈
 * channel|dm; DMs derive their title client-side from the other members.
 * Collab/call tables from the legacy app are intentionally dropped.
 */
export const ToodleMigrations = Migrator.fromRecord({
  "0001_toodle": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists channel (
      id text primary key,
      workspace_id text not null,
      list_id text,
      kind text not null default 'channel',
      name text not null,
      topic text,
      is_read_only boolean not null default false,
      source_provider text,
      source_external_id text,
      source_url text,
      avatar_url text,
      dm_key text,
      created_by text,
      created_by_type text not null default 'user',
      position integer not null default 0,
      last_message_at timestamptz,
      archived_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists channel_workspace_idx on channel (workspace_id)`;
    yield* sql`create index if not exists channel_dm_key_idx on channel (workspace_id, dm_key)`;
    yield* sql`create index if not exists channel_ws_kind_name_idx on channel (workspace_id, kind, name)`;

    yield* sql`create table if not exists channel_member (
      id text primary key,
      workspace_id text not null,
      channel_id text not null,
      member_type text not null,
      user_id text,
      bot_id text,
      role text not null default 'member',
      joined_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists channel_member_channel_idx on channel_member (channel_id)`;
    yield* sql`create index if not exists channel_member_user_idx on channel_member (user_id, channel_id)`;
    yield* sql`create index if not exists channel_member_bot_idx on channel_member (bot_id, channel_id)`;

    yield* sql`create table if not exists message (
      id text primary key,
      workspace_id text not null,
      channel_id text not null,
      author_type text not null,
      user_id text,
      bot_id text,
      author_name text,
      author_avatar_url text,
      external_id text,
      source_url text,
      text text not null default '',
      blocks jsonb,
      reply_to_id text,
      collab jsonb,
      rolled_back_at timestamptz,
      edited_at timestamptz,
      deleted_at timestamptz,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists message_channel_created_idx on message (channel_id, created_at)`;
    yield* sql`create index if not exists message_reply_idx on message (reply_to_id)`;
    yield* sql`create index if not exists message_workspace_created_idx on message (workspace_id, created_at)`;

    yield* sql`create table if not exists reaction (
      id text primary key,
      workspace_id text not null,
      message_id text not null,
      actor_id text not null,
      emoji text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists reaction_message_idx on reaction (message_id, actor_id, emoji)`;

    yield* sql`create table if not exists pin (
      id text primary key,
      workspace_id text not null,
      channel_id text not null,
      message_id text not null,
      pinned_by text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists pin_channel_idx on pin (channel_id)`;
    yield* sql`create index if not exists pin_message_idx on pin (message_id)`;

    yield* sql`create table if not exists saved (
      id text primary key,
      workspace_id text not null,
      message_id text not null,
      user_id text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists saved_user_idx on saved (user_id)`;
    yield* sql`create index if not exists saved_message_user_idx on saved (message_id, user_id)`;

    yield* sql`create table if not exists draft (
      id text primary key,
      workspace_id text not null,
      channel_id text not null,
      user_id text not null,
      text text not null default '',
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists draft_channel_user_idx on draft (channel_id, user_id)`;

    yield* sql`create table if not exists read_state (
      id text primary key,
      workspace_id text not null,
      channel_id text not null,
      user_id text not null,
      last_read_message_id text,
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists read_state_channel_user_idx on read_state (channel_id, user_id)`;

    yield* sql`create table if not exists asset (
      id text primary key,
      workspace_id text not null,
      channel_id text,
      uploader_actor_id text not null,
      filename text not null,
      content_type text,
      size integer not null default 0,
      storage_key text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists asset_channel_idx on asset (channel_id)`;

    yield* sql`create table if not exists bot (
      id text primary key,
      workspace_id text not null,
      name text not null,
      kind text not null default 'generic',
      api_key_id text,
      avatar_emoji text,
      description text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists bot_workspace_idx on bot (workspace_id)`;
    yield* sql`create index if not exists bot_api_key_idx on bot (workspace_id, api_key_id)`;

    yield* sql`create table if not exists message_action (
      id text primary key,
      workspace_id text not null,
      message_id text not null,
      channel_id text not null,
      bot_id text not null,
      action_id text not null,
      value text,
      user_id text not null,
      acknowledged_at timestamptz,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists message_action_bot_created_idx on message_action (bot_id, created_at)`;
    yield* sql`create index if not exists message_action_message_idx on message_action (message_id)`;

    yield* sql`create table if not exists conversation_list (
      id text primary key,
      workspace_id text not null,
      space_id text,
      name text not null,
      position integer not null default 0,
      is_default boolean not null default false,
      created_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists conversation_list_workspace_idx on conversation_list (workspace_id, position)`;
  }),

  // Runtime bots (agent collaborators owned by another plugin, e.g. decode) + the durable delivery outbox toward them.
  "0002_runtime_bots": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table bot add column if not exists runtime_plugin text`;
    yield* sql`alter table bot add column if not exists runtime_ref text`;
    yield* sql`alter table bot add column if not exists runtime_enabled boolean not null default false`;
    yield* sql`create unique index if not exists bot_runtime_ref_idx on bot (workspace_id, runtime_plugin, runtime_ref) where runtime_ref is not null`;
    yield* sql`create table if not exists runtime_event (
      id text primary key,
      workspace_id text not null,
      bot_id text not null,
      runtime_plugin text not null,
      kind text not null,
      payload jsonb not null,
      message_action_id text,
      state text not null default 'pending',
      attempts integer not null default 0,
      last_error text,
      next_attempt_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      delivered_at timestamptz
    )`;
    yield* sql`create index if not exists runtime_event_pending_idx on runtime_event (state, next_attempt_at)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: ToodleMigrations, table: "toodle_migrations" });
}
