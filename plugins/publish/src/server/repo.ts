import { createHash } from "node:crypto";
import type { Effect } from "effect";
import type { PluginDatabase } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import type { SiteView, VersionView } from "./domain.js";

/** The plugin's own database handle; its role is scoped to its own schema. */
export type Db = PluginDatabase;

export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export const newId = () => ulid();

export const iso = (value: Date | string | null | undefined): string | null =>
  value == null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

export interface SiteRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  slug: string;
  active_version_id: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface VersionRow {
  id: string;
  site_id: string;
  workspace_id: string;
  number: number | string;
  status: "draft" | "final";
  message: string | null;
  config: unknown;
  file_count: number | string;
  total_bytes: number | string;
  created_by: string | null;
  created_at: Date | string;
  finalized_at: Date | string | null;
}

export interface FileRow {
  version_id: string;
  site_id: string;
  path: string;
  sha256: string;
  size: number | string;
  content_type: string;
}

// ── sites ───────────────────────────────────────────────────────────────────

export const listSiteRows = (db: Db, workspaceId: string, spaceId: string) =>
  db`select * from site where workspace_id = ${workspaceId} and space_id = ${spaceId} order by created_at desc` as unknown as Effect.Effect<SiteRow[]>;

export const findSite = (db: Db, workspaceId: string, siteId: string) =>
  db`select * from site where id = ${siteId} and workspace_id = ${workspaceId}` as unknown as Effect.Effect<SiteRow[]>;

export const findSiteBySlug = (db: Db, slug: string) => db`select id from site where slug = ${slug}` as unknown as Effect.Effect<Array<{ id: string }>>;

export const insertSite = (db: Db, row: { id: string; workspaceId: string; spaceId: string; name: string; slug: string; createdBy: string | null }) =>
  db`insert into site (id, workspace_id, space_id, name, slug, created_by)
     values (${row.id}, ${row.workspaceId}, ${row.spaceId}, ${row.name}, ${row.slug}, ${row.createdBy})`;

export const updateSiteName = (db: Db, siteId: string, name: string) => db`update site set name = ${name}, updated_at = now() where id = ${siteId}`;

export const deleteSite = (db: Db, siteId: string) => db`delete from site where id = ${siteId}`;

export const setActiveVersion = (db: Db, siteId: string, versionId: string) =>
  db`update site set active_version_id = ${versionId}, updated_at = now() where id = ${siteId}`;

// ── domains ─────────────────────────────────────────────────────────────────

export const listDomains = (db: Db, siteId: string) =>
  db`select host from site_domain where site_id = ${siteId} order by created_at` as unknown as Effect.Effect<Array<{ host: string }>>;

export const insertDomain = (db: Db, host: string, siteId: string, workspaceId: string) =>
  db`insert into site_domain (host, site_id, workspace_id) values (${host}, ${siteId}, ${workspaceId})`;

export const deleteDomain = (db: Db, siteId: string, host: string) => db`delete from site_domain where site_id = ${siteId} and host = ${host}`;

export const countDomains = (db: Db, siteId: string) =>
  db`select count(*)::int as n from site_domain where site_id = ${siteId}` as unknown as Effect.Effect<Array<{ n: number }>>;

// ── versions ────────────────────────────────────────────────────────────────

export const findVersion = (db: Db, siteId: string, versionId: string) =>
  db`select * from site_version where id = ${versionId} and site_id = ${siteId}` as unknown as Effect.Effect<VersionRow[]>;

export const listVersions = (db: Db, siteId: string) =>
  db`select * from site_version where site_id = ${siteId} order by number desc` as unknown as Effect.Effect<VersionRow[]>;

export const versionNumber = (db: Db, versionId: string) =>
  db`select number from site_version where id = ${versionId}` as unknown as Effect.Effect<Array<{ number: number | string }>>;

/** Numbering is per site; computing max+1 inside the insert keeps it correct without an explicit transaction. */
export const insertNextVersion = (db: Db, row: { id: string; siteId: string; workspaceId: string; message: string | null; createdBy: string | null }) =>
  db`insert into site_version (id, site_id, workspace_id, number, status, message, config, created_by)
     select ${row.id}, ${row.siteId}, ${row.workspaceId},
            coalesce((select max(number) from site_version where site_id = ${row.siteId}), 0) + 1,
            'draft', ${row.message}, '{}'::jsonb, ${row.createdBy}`;

export const cloneVersionFiles = (db: Db, fromVersionId: string, toVersionId: string) =>
  db`insert into site_file (version_id, site_id, path, sha256, size, content_type)
     select ${toVersionId}, site_id, path, sha256, size, content_type from site_file where version_id = ${fromVersionId}`;

export const copyVersionConfig = (db: Db, fromVersionId: string, toVersionId: string) =>
  db`update site_version set config = (select config from site_version where id = ${fromVersionId}) where id = ${toVersionId}`;

export const setVersionConfig = (db: Db, versionId: string, config: unknown) =>
  db`update site_version set config = ${JSON.stringify(config ?? {})}::jsonb where id = ${versionId}`;

export const setVersionMessage = (db: Db, versionId: string, message: string | null) =>
  db`update site_version set message = ${message} where id = ${versionId}`;

export const finalizeVersion = (db: Db, versionId: string) =>
  db`update site_version set status = 'final', finalized_at = now() where id = ${versionId} and status = 'draft'`;

export const deleteVersion = (db: Db, versionId: string) => db`delete from site_version where id = ${versionId}`;

export const versionTotals = (db: Db, versionId: string) =>
  db`select file_count, total_bytes from site_version where id = ${versionId}` as unknown as Effect.Effect<
    Array<{ file_count: number | string; total_bytes: number | string }>
  >;

export const recountVersion = (db: Db, versionId: string) =>
  db`update site_version set
       file_count = (select count(*) from site_file where version_id = ${versionId}),
       total_bytes = (select coalesce(sum(size), 0) from site_file where version_id = ${versionId})
     where id = ${versionId}`;

// ── files ───────────────────────────────────────────────────────────────────

export const listFiles = (db: Db, versionId: string) =>
  db`select * from site_file where version_id = ${versionId} order by path` as unknown as Effect.Effect<FileRow[]>;

export const findFile = (db: Db, versionId: string, path: string) =>
  db`select * from site_file where version_id = ${versionId} and path = ${path}` as unknown as Effect.Effect<FileRow[]>;

export const upsertFile = (db: Db, row: { versionId: string; siteId: string; path: string; sha256: string; size: number; contentType: string }) =>
  db`insert into site_file (version_id, site_id, path, sha256, size, content_type)
     values (${row.versionId}, ${row.siteId}, ${row.path}, ${row.sha256}, ${row.size}, ${row.contentType})
     on conflict (version_id, path) do update set sha256 = excluded.sha256, size = excluded.size, content_type = excluded.content_type`;

export const deleteFiles = (db: Db, versionId: string) => db`delete from site_file where version_id = ${versionId}`;

export const deleteFileRow = (db: Db, versionId: string, path: string) => db`delete from site_file where version_id = ${versionId} and path = ${path}`;

export const shasOfVersion = (db: Db, versionId: string) =>
  db`select distinct sha256 from site_file where version_id = ${versionId}` as unknown as Effect.Effect<Array<{ sha256: string }>>;

export const shasOfSite = (db: Db, siteId: string) =>
  db`select distinct sha256 from site_file where site_id = ${siteId}` as unknown as Effect.Effect<Array<{ sha256: string }>>;

export const stillReferenced = (db: Db, siteId: string, candidates: string[]) =>
  db`select distinct sha256 from site_file where site_id = ${siteId} and sha256 = any(${candidates}::text[])` as unknown as Effect.Effect<
    Array<{ sha256: string }>
  >;

// ── views ───────────────────────────────────────────────────────────────────

export const siteView = (row: SiteRow, domains: string[], activeNumber: number | null, sitesDomain: string | null): SiteView => ({
  id: row.id,
  spaceId: row.space_id,
  name: row.name,
  slug: row.slug,
  activeVersionId: row.active_version_id,
  activeVersionNumber: activeNumber,
  domains,
  hosts: [...(sitesDomain ? [`${row.slug}.${sitesDomain}`] : []), ...domains],
  createdAt: iso(row.created_at)!,
  updatedAt: iso(row.updated_at)!,
});

export const versionView = (row: VersionRow, activeId?: string | null): VersionView => ({
  id: row.id,
  siteId: row.site_id,
  number: Number(row.number),
  status: row.status,
  message: row.message,
  config: row.config ?? {},
  fileCount: Number(row.file_count),
  totalBytes: Number(row.total_bytes),
  createdAt: iso(row.created_at)!,
  finalizedAt: iso(row.finalized_at),
  active: activeId === undefined ? undefined : row.id === activeId,
});
