import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/**
 * One site belongs to a Space; every table carries `workspace_id` because the plugin role is shared across
 * workspaces. Versions are immutable once finalized (like a hosting release); `site.active_version_id` is the live one.
 * Blobs live in object storage at `sites/<site_id>/<sha256>` — content-addressed and shared between versions of a site,
 * so cloning a version costs no bytes.
 */
export const PublishMigrations = Migrator.fromRecord({
  "0001_publish": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists site (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      slug text not null unique,
      active_version_id text,
      created_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists site_space_idx on site (workspace_id, space_id)`;

    yield* sql`create table if not exists site_domain (
      host text primary key,
      site_id text not null references site(id) on delete cascade,
      workspace_id text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists site_domain_site_idx on site_domain (site_id)`;

    yield* sql`create table if not exists site_version (
      id text primary key,
      site_id text not null references site(id) on delete cascade,
      workspace_id text not null,
      number integer not null,
      status text not null default 'draft' check (status in ('draft','final')),
      message text,
      config jsonb not null default '{}'::jsonb,
      file_count integer not null default 0,
      total_bytes bigint not null default 0,
      created_by text,
      created_at timestamptz not null default now(),
      finalized_at timestamptz,
      unique (site_id, number)
    )`;

    yield* sql`create table if not exists site_file (
      version_id text not null references site_version(id) on delete cascade,
      site_id text not null,
      path text not null,
      sha256 text not null,
      size bigint not null,
      content_type text not null,
      primary key (version_id, path)
    )`;
    yield* sql`create index if not exists site_file_blob_idx on site_file (site_id, sha256)`;

    // Installation-wide defaults for the pages hosts this plugin serves. One row; the console hands the operator's
    // configured domain to the plugin at boot and the operator can override it from the plugin's own settings screen.
    yield* sql`create table if not exists publish_setting (
      id text primary key check (id = 'default'),
      sites_domain text,
      max_files integer not null default 5000,
      max_file_mb integer not null default 100,
      max_version_mb integer not null default 500,
      max_zip_mb integer not null default 500,
      updated_at timestamptz not null default now()
    )`;
    yield* sql`insert into publish_setting (id) values ('default') on conflict (id) do nothing`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: PublishMigrations, table: "publish_migrations" });
}
