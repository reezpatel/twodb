import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// One database schema per plugin (provisioned by the host). Every row carries workspace_id.
//   place        nested places (room › shelf › drawer › box …), self-referencing
//   item         the things; `code` = our printed label, `barcodes` = manufacturer EAN/UPC/QR payloads
//   code         pool of every label code ever generated (7-day reissue rule)
//   code_batch   one row per bulk print run
//   image        small re-encoded photos (the client downsizes before upload)
//   activity     append-only audit trail
const initial = Effect.gen(function* () {
  const sql = yield* PluginDatabase;
  yield* sql`create table if not exists place (
    id text primary key, workspace_id text not null, code text, name text not null, kind text not null default 'box',
    parent_id text, description text not null default '', color text, image_id text,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  yield* sql`create unique index if not exists place_code_uq on place (workspace_id, code) where code is not null`;
  yield* sql`create index if not exists place_parent_idx on place (workspace_id, parent_id)`;

  yield* sql`create table if not exists item (
    id text primary key, workspace_id text not null, code text, name text not null, description text not null default '',
    category text not null default 'other', quantity double precision not null default 0, unit text not null default 'pcs',
    min_quantity double precision, location_id text,
    tags jsonb not null default '[]'::jsonb, barcodes jsonb not null default '[]'::jsonb, specs jsonb not null default '{}'::jsonb,
    image_ids jsonb not null default '[]'::jsonb,
    mpn text not null default '', manufacturer text not null default '', supplier text not null default '',
    unit_cost double precision, purchase_url text not null default '', datasheet_url text not null default '',
    notes text not null default '', favorite boolean not null default false,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now())`;
  yield* sql`create unique index if not exists item_code_uq on item (workspace_id, code) where code is not null`;
  yield* sql`create index if not exists item_location_idx on item (workspace_id, location_id)`;
  yield* sql`create index if not exists item_barcodes_idx on item using gin (barcodes)`;

  yield* sql`create table if not exists code_batch (
    id text primary key, workspace_id text not null, count integer not null, note text not null default '',
    created_at timestamptz not null default now())`;
  yield* sql`create table if not exists code (
    workspace_id text not null, code text not null, batch_id text, generated_at timestamptz not null default now(),
    primary key (workspace_id, code))`;
  yield* sql`create index if not exists code_batch_idx on code (workspace_id, batch_id)`;

  yield* sql`create table if not exists image (
    id text primary key, workspace_id text not null, mime text not null, data bytea not null,
    created_at timestamptz not null default now())`;

  yield* sql`create table if not exists activity (
    id text primary key, workspace_id text not null, target_kind text not null, target_id text not null,
    target_name text not null, action text not null, detail jsonb not null default '{}'::jsonb, actor text,
    at timestamptz not null default now())`;
  yield* sql`create index if not exists activity_ws_idx on activity (workspace_id, id desc)`;
  yield* sql`create index if not exists activity_target_idx on activity (workspace_id, target_id)`;
});

export const runMigrations = () => Migrator.make({})({ loader: Migrator.fromRecord({ "1_initial": initial }), table: "repack_migrations" });
