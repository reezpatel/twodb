import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// Inkeep schema (ported from apps/twopin's applySchema, squashed to one fresh v1 migration — no data
// migration: the app is reference-only now). The plugin role owns `plugin_inkeep` (search_path set by
// the console), so DDL is allowed.
//
// Binary assets (pin images/favicons/media, bookmark favicons) are NOT stored in the DB: rows hold
// object-storage keys (`assets/<workspace>/<kind>/<id>`), which clients read through short-lived
// presigned URLs minted per response by `asset-urls.ts`.

/** The migrations as a plain ordered record (exported so tests can replay a prefix to seed legacy state). */
export const InkeepMigrationRecord = {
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

  // A pin owns an ORDERED list of uploaded assets (images incl. GIF, videos). Until now a pin had at
  // most one (`pin.media_key` / `media_content_type`); those columns stay and are backfilled into
  // `pin_asset` at position 0 so every existing media pin keeps working — nothing is dropped.
  //
  // Rollback: `drop table pin_asset`. The legacy columns still hold the single asset for old pins.
  "0003_pin_assets": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists pin_asset (
      id text primary key,
      workspace_id text not null,
      pin_id text not null references pin (id) on delete cascade,
      upload_id text references upload (id) on delete set null,
      key text not null,
      content_type text not null,
      size bigint not null default 0,
      position int not null default 0,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create unique index if not exists pin_asset_position_idx on pin_asset (pin_id, position)`;
    yield* sql`create index if not exists pin_asset_workspace_idx on pin_asset (workspace_id)`;
    // Backfill single-media pins. Deterministic ids make this idempotent; `media_key` is left untouched.
    yield* sql`insert into pin_asset (id, workspace_id, pin_id, upload_id, key, content_type, size, position)
      select 'pa_' || p.id, p.workspace_id, p.id, u.id, p.media_key, p.media_content_type, coalesce(u.size, 0), 0
      from pin p
      left join upload u on u.pin_id = p.id and u.key = p.media_key
      where p.media_key is not null and p.media_content_type is not null
      on conflict (id) do nothing`;
  }),

  // A pin can hold ANY file (documents, archives, audio, …), not just images and videos. The asset
  // row remembers the name the sender gave it — what the card shows under the file-type icon —
  // and the S3 key carries no extension, so without this the name would be lost. Null for assets
  // created before (clients fall back to the content type).
  //
  // Rollback: `alter table pin_asset drop column file_name`, same for `upload`.
  "0004_asset_file_name": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table upload add column if not exists file_name text`;
    yield* sql`alter table pin_asset add column if not exists file_name text`;
  }),

  // Bookmark favicons are refreshed in the background (sites rebrand, icons expire, bookmarks that arrived
  // through browser sync never had one). The job picks bookmarks whose last attempt is older than 3 days
  // or was never made; null = never attempted. The index serves that scan per workspace.
  //
  // Rollback: `drop index bookmark_favicon_refresh_idx; alter table bookmark drop column favicon_fetched_at`.
  "0005_bookmark_favicon_refresh": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table bookmark add column if not exists favicon_fetched_at timestamptz`;
    yield* sql`create index if not exists bookmark_favicon_refresh_idx on bookmark (workspace_id, favicon_fetched_at)`;
    // A favicon refresh is cosmetic: it must not bump `rev`/`updated_at`, or every browser would pull the
    // bookmark as "changed" each cycle. The sync trigger skips writes that touch only the favicon columns.
    // (Nested IFs: the folder table has no url/title columns, so the field comparison must only be
    // evaluated for bookmark rows.)
    yield* sql`create or replace function inkeep_sync_touch() returns trigger as $$
      begin
        if tg_op = 'UPDATE' and tg_table_name = 'bookmark' then
          if new.url is not distinct from old.url
             and new.title is not distinct from old.title
             and new.description is not distinct from old.description
             and new.folder_id is not distinct from old.folder_id
             and new.prev_folder_id is not distinct from old.prev_folder_id
             and new.position is not distinct from old.position
          then
            return new;
          end if;
        end if;
        new.rev := nextval('inkeep_sync_rev_seq');
        new.updated_at := now();
        return new;
      end
    $$ language plpgsql`;
  }),
} satisfies Record<string, Effect.Effect<void, unknown, import("@effect/sql/SqlClient").SqlClient>>;

export const InkeepMigrations: Migrator.Loader = Migrator.fromRecord(InkeepMigrationRecord);

export function runMigrations() {
  return Migrator.make({})({ loader: InkeepMigrations, table: "inkeep_migrations" });
}

