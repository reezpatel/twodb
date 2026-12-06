import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// ---------------------------------------------------------------------------
// Two Draw schema. The plugin role owns `plugin_two_draw` (search_path is set
// by the console), so DDL — including the per-database dynamic tables
// `db_<uuid>` created at runtime — is allowed.
//
//  database_record — ONE polymorphic node table:
//    kind = 'database' : a database. Its rows' property values live in the
//                        dynamic table db_<uuid> (see domain/dynamic-table.ts)
//    kind = 'field'    : a field (column) of a database. parent_id = database.
//                        The physical column in db_<uuid> is named by the
//                        field's uuid.
//    kind = 'page'     : a note. content = raw TipTap JSON. database_id = the
//                        database holding its properties (the space's default
//                        "Notes" database unless its parent is a database).
//  database_view   — saved views of a database (table/kanban/list/…)
//  record_link     — page → page mentions (backlinks), rebuilt on save
//  asset           — uploaded images / covers (metadata only; bytes live in S3)
// ---------------------------------------------------------------------------

export const TwoDrawMigrations = Migrator.fromRecord({
  "0001_two_draw": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists database_record (
      id uuid primary key,
      workspace_id text not null,
      space_id text not null,
      kind text not null check (kind in ('database','field','page')),
      parent_id uuid references database_record(id) on delete cascade,
      database_id uuid references database_record(id) on delete cascade,
      title text not null default '',
      icon text,
      cover text,
      content jsonb,
      config jsonb not null default '{}'::jsonb,
      text_content text not null default '',
      search tsvector generated always as (
        setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple', left(coalesce(text_content, ''), 100000)), 'B')
      ) stored,
      position double precision not null default 0,
      is_favorite boolean not null default false,
      created_by text,
      updated_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      deleted_at timestamptz,
      trash_root_id uuid
    )`;
    yield* sql`create index if not exists database_record_scope_kind_idx on database_record (workspace_id, space_id, kind) where deleted_at is null`;
    yield* sql`create index if not exists database_record_parent_idx on database_record (parent_id)`;
    yield* sql`create index if not exists database_record_database_idx on database_record (database_id, kind)`;
    yield* sql`create index if not exists database_record_search_idx on database_record using gin (search)`;
    yield* sql`create index if not exists database_record_trash_idx on database_record (trash_root_id) where trash_root_id is not null`;
    // One default "Notes" database per space.
    yield* sql`create unique index if not exists database_record_default_db_uq on database_record (workspace_id, space_id)
      where kind = 'database' and (config->>'isDefault') = 'true'`;

    yield* sql`create table if not exists database_view (
      id uuid primary key,
      workspace_id text not null,
      database_id uuid not null references database_record(id) on delete cascade,
      name text not null,
      type text not null check (type in ('table','kanban','list','gallery','calendar')),
      position double precision not null default 0,
      config jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists database_view_db_idx on database_view (database_id)`;

    yield* sql`create table if not exists record_link (
      source_id uuid not null references database_record(id) on delete cascade,
      target_id uuid not null references database_record(id) on delete cascade,
      primary key (source_id, target_id)
    )`;
    yield* sql`create index if not exists record_link_target_idx on record_link (target_id)`;

    // Assets are metadata only — the bytes are uploaded straight to object storage via presigned URLs.
    yield* sql`create table if not exists asset (
      id uuid primary key,
      workspace_id text not null,
      space_id text not null default 'default',
      record_id uuid references database_record(id) on delete set null,
      name text not null default '',
      content_type text not null,
      size bigint not null,
      key text not null,
      created_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists asset_scope_idx on asset (workspace_id, created_at desc)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: TwoDrawMigrations, table: "two_draw_migrations" });
}
