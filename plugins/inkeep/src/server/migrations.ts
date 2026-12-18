import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// Inkeep schema (ported from apps/twopin's applySchema, squashed to one fresh v1 migration — no data
// migration: the app is reference-only now). The plugin role owns `plugin_inkeep` (search_path set by
// the console), so DDL is allowed.
//
// Binary assets (pin images/favicons/media, bookmark favicons) are NOT stored in the DB anymore: rows
// hold object-storage keys (`assets/<workspace>/<kind>/<id>`) served through the plugin's declared
// HTTP routes, which stream from plugin object storage.

export const InkeepMigrations = Migrator.fromRecord({
  "0001_inkeep": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists board (
      id text primary key,
      workspace_id text not null,
      space_id text,
      name text not null,
      description text,
      created_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists board_workspace_idx on board (workspace_id)`;

    yield* sql`create table if not exists pin (
      id text primary key,
      workspace_id text not null,
      board_id text not null references board (id) on delete cascade,
      url text,
      final_url text,
      title text,
      description text,
      note text,
      site_name text,
      status text not null default 'pending',
      fetch_error text,
      fetched_at timestamptz,
      image_key text,
      image_content_type text,
      favicon_key text,
      favicon_content_type text,
      hero_kind text,
      hero_content_type text,
      media_key text,
      media_content_type text,
      tags jsonb not null default '[]'::jsonb,
      created_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists pin_board_idx on pin (board_id)`;
    yield* sql`create index if not exists pin_workspace_idx on pin (workspace_id)`;
    yield* sql`create index if not exists pin_workspace_created_idx on pin (workspace_id, created_at desc)`;

    yield* sql`create sequence if not exists inkeep_sync_rev_seq`;

    yield* sql`create table if not exists bookmark_folder (
      id text primary key,
      workspace_id text not null,
      name text not null,
      parent_id text references bookmark_folder (id) on delete cascade,
      position double precision not null default 0,
      system_kind text,
      prev_parent_id text,
      rev bigint not null default nextval('inkeep_sync_rev_seq'),
      updated_at timestamptz not null default now(),
      created_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists bookmark_folder_workspace_idx on bookmark_folder (workspace_id)`;
    yield* sql`create index if not exists bookmark_folder_rev_idx on bookmark_folder (workspace_id, rev)`;

    yield* sql`create table if not exists bookmark (
      id text primary key,
      workspace_id text not null,
      folder_id text references bookmark_folder (id) on delete cascade,
      url text not null,
      title text,
      description text,
      favicon_key text,
      favicon_content_type text,
      position double precision not null default 0,
      prev_folder_id text,
      rev bigint not null default nextval('inkeep_sync_rev_seq'),
      updated_at timestamptz not null default now(),
      created_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists bookmark_folder_idx on bookmark (folder_id)`;
    yield* sql`create index if not exists bookmark_workspace_idx on bookmark (workspace_id)`;
    yield* sql`create index if not exists bookmark_rev_idx on bookmark (workspace_id, rev)`;

    yield* sql`create table if not exists workspace_settings (
      workspace_id text primary key,
      default_board_id text
    )`;

    // Sync revision feed trigger (the sequence itself is created above, before the tables that use it).
    yield* sql`create or replace function inkeep_sync_touch() returns trigger as $$
      begin
        new.rev := nextval('inkeep_sync_rev_seq');
        new.updated_at := now();
        return new;
      end
    $$ language plpgsql`;
    for (const t of ["bookmark_folder", "bookmark"]) {
      yield* sql`drop trigger if exists ${sql(`${t}_sync_touch`)} on ${sql(t)}`;
      yield* sql`create trigger ${sql(`${t}_sync_touch`)} before insert or update on ${sql(t)} for each row execute function inkeep_sync_touch()`;
    }
  }),

  // Direct-to-storage uploads: the client gets a presigned PUT, uploads the bytes straight to object
  // storage, then creates a pin referencing the upload (the plugin verifies the object before attaching).
  // A row is a *promise* that an object will be attached; anything not attached within a day is
  // garbage-collected (object deleted). `status` is `pending` until a pin owns the row (`attached`).
  "0002_uploads": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists upload (
      id text primary key,
      workspace_id text not null,
      key text not null,
      content_type text not null,
      size bigint not null,
      status text not null default 'pending',
      pin_id text,
      created_at timestamptz not null default now(),
      expires_at timestamptz
    )`;
    yield* sql`create index if not exists upload_workspace_idx on upload (workspace_id, status)`;
    yield* sql`create index if not exists upload_expires_idx on upload (status, expires_at)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: InkeepMigrations, table: "inkeep_migrations" });
}

