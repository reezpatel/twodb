import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// TwoDrive schema. The plugin role owns its schema (search_path set by the console), so DDL is allowed.
//
// Backend (S3-compatible bucket or local path) → VirtualStorage (a prefix on a backend — the browsable "drive")
// → Entry (the central file table: every file/folder row; the source of truth — backends are never listed to
// answer reads). Plus app-folder overrides, S3-surface access keys and share links.

export const TwoDriveMigrations = Migrator.fromRecord({
  "0001_twodrive": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists backend (
      id text primary key,
      workspace_id text not null,
      name text not null,
      type text not null,
      config jsonb not null,
      enabled boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists backend_workspace_name_idx on backend (workspace_id, name)`;

    yield* sql`create table if not exists virtual_storage (
      id text primary key,
      workspace_id text not null,
      backend_id text not null,
      name text not null,
      prefix text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists virtual_storage_backend_idx on virtual_storage (backend_id)`;
    yield* sql`create unique index if not exists virtual_storage_workspace_name_idx on virtual_storage (workspace_id, name)`;
    yield* sql`create unique index if not exists virtual_storage_prefix_idx on virtual_storage (backend_id, prefix)`;

    // Unique per (virtual_storage, path) including trashed entries, so a trashed file and a live file at the
    // same path can coexist.
    yield* sql`create table if not exists entry (
      id text primary key,
      workspace_id text not null,
      virtual_storage_id text not null,
      path text not null,
      type text not null,
      size bigint not null default 0,
      mime_type text,
      preview_type text,
      etag text,
      deleted_at timestamptz,
      original_path text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists entry_vs_path_idx on entry (virtual_storage_id, path)`;
    yield* sql`create index if not exists entry_vs_deleted_updated_idx on entry (virtual_storage_id, deleted_at, updated_at)`;

    yield* sql`create table if not exists app_override (
      id text primary key,
      workspace_id text not null,
      app_id text not null,
      virtual_storage_id text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists app_override_workspace_app_idx on app_override (workspace_id, app_id)`;

    yield* sql`create table if not exists access_key (
      id text primary key,
      workspace_id text not null,
      virtual_storage_id text not null,
      access_key_id text not null,
      secret_hash text not null,
      label text not null default '',
      created_at timestamptz not null default now(),
      last_used_at timestamptz
    )`;
    yield* sql`create index if not exists access_key_vs_idx on access_key (virtual_storage_id)`;
    yield* sql`create unique index if not exists access_key_key_idx on access_key (access_key_id)`;

    yield* sql`create table if not exists share_link (
      id text primary key,
      workspace_id text not null,
      virtual_storage_id text not null,
      entry_id text not null,
      token text not null,
      expires_at timestamptz,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists share_link_token_idx on share_link (token)`;
  }),
});

export const runMigrations = () => Migrator.make({})({ loader: TwoDriveMigrations, table: "twodrive_migrations" });
