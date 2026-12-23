import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// Identical to apps/layer/src/db/schema.ts (no data migration — fresh installs only).
export const LayerMigrations = Migrator.fromRecord({
  "0001_layer": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`
      create table if not exists board_groups (
        id text primary key,
        workspace_id text not null,
        space_id text not null,
        name text not null,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        unique (workspace_id, space_id, name)
      )`;
    yield* sql`create index if not exists board_groups_workspace_idx on board_groups (workspace_id)`;

    yield* sql`
      create table if not exists boards (
        id text primary key,
        workspace_id text not null,
        group_id text not null,
        kind text not null check (kind in ('diagram','doc')),
        name text not null,
        description text not null default '',
        doc_markdown text not null default '',
        doc_version integer not null default 0,
        last_seq bigint not null default 0,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        deleted_at timestamptz
      )`;
    yield* sql`create index if not exists boards_workspace_idx on boards (workspace_id) where deleted_at is null`;

    yield* sql`
      create table if not exists items (
        id text primary key,
        board_id text not null references boards(id) on delete cascade,
        key text,
        type text not null,
        parent_id text,
        x double precision not null default 0,
        y double precision not null default 0,
        width double precision not null default 0,
        height double precision not null default 0,
        z_index double precision not null default 0,
        locked boolean not null default false,
        pinned boolean not null default false,
        data jsonb not null default '{}'::jsonb,
        version integer not null default 1,
        created_by text not null,
        updated_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        deleted_at timestamptz
      )`;
    yield* sql`create index if not exists items_board_idx on items (board_id) where deleted_at is null`;
    yield* sql`create unique index if not exists items_board_key_uq on items (board_id, key) where deleted_at is null and key is not null`;

    yield* sql`
      create table if not exists board_events (
        seq bigserial primary key,
        board_id text not null references boards(id) on delete cascade,
        actor text not null,
        origin text,
        batch_id text not null,
        label text,
        payload jsonb not null,
        created_at timestamptz not null default now()
      )`;
    yield* sql`create index if not exists board_events_board_seq_idx on board_events (board_id, seq)`;

    yield* sql`
      create table if not exists assets (
        id text primary key,
        board_id text not null references boards(id) on delete cascade,
        workspace_id text not null,
        s3_key text not null,
        content_type text not null,
        size integer not null default 0,
        name text not null,
        created_by text not null,
        created_at timestamptz not null default now()
      )`;
    yield* sql`create index if not exists assets_board_idx on assets (board_id)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: LayerMigrations, table: "layer_migrations" });
}

