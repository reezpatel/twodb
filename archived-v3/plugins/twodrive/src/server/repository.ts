import { Effect } from "effect";
import { ulid } from "ulid";
import type { PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
import type { SqlError } from "@effect/sql/SqlError";
import type { Backend, BackendType, Entry, PreviewType, StorageUsage, VirtualStorage } from "./domain.js";
import { publicConfigOf } from "./storage/registry.js";

export type Db = SqlClient;

// --- row types (snake_case straight from Postgres; timestamptz → Date | string) ---------------------------------

export interface BackendRow {
  id: string;
  workspace_id: string;
  name: string;
  type: BackendType;
  /** jsonb — may hold an encrypted `secretAccessKey`. */
  config: Record<string, unknown>;
  enabled: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface VirtualStorageRow {
  id: string;
  workspace_id: string;
  backend_id: string;
  name: string;
  prefix: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface EntryRow {
  id: string;
  workspace_id: string;
  virtual_storage_id: string;
  path: string;
  type: "file" | "folder";
  size: number | string;
  mime_type: string | null;
  preview_type: PreviewType | null;
  etag: string | null;
  deleted_at: Date | string | null;
  original_path: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AppOverrideRow {
  id: string;
  workspace_id: string;
  app_id: string;
  virtual_storage_id: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AccessKeyRow {
  id: string;
  workspace_id: string;
  virtual_storage_id: string;
  access_key_id: string;
  secret_hash: string;
  label: string;
  created_at: Date | string;
  last_used_at: Date | string | null;
}

export interface ShareRow {
  id: string;
  workspace_id: string;
  virtual_storage_id: string;
  entry_id: string;
  token: string;
  expires_at: Date | string | null;
  created_at: Date | string;
}

// --- helpers ------------------------------------------------------------------------------------------------

export const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export const rowToEntry = (r: EntryRow): Entry => ({
  id: r.id,
  path: r.path,
  name: r.path.split("/").pop() ?? r.path,
  type: r.type,
  size: Number(r.size),
  mimeType: r.mime_type,
  previewType: r.preview_type,
  etag: r.etag,
  deleted: r.deleted_at != null,
  originalPath: r.original_path,
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

export const rowToBackend = (r: BackendRow): Backend => ({
  id: r.id,
  name: r.name,
  type: r.type,
  enabled: r.enabled,
  config: publicConfigOf(r.type, r.config ?? {}),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

export const rowToStorage = (r: VirtualStorageRow, defaultId: string | null, usage: StorageUsage): VirtualStorage => ({
  id: r.id,
  backendId: r.backend_id,
  name: r.name,
  prefix: r.prefix,
  isDefault: r.id === defaultId,
  usage,
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

// --- backends -----------------------------------------------------------------------------------------------

export const listBackends = (sql: Db, workspaceId: string) =>
  Effect.map(sql`select * from backend where workspace_id = ${workspaceId} order by name`, (rows) => (rows as unknown as BackendRow[]).map(rowToBackend));

export const getBackend = (sql: Db, workspaceId: string, id: string) =>
  Effect.map(sql`select * from backend where workspace_id = ${workspaceId} and id = ${id}`, (rows) => (rows[0] as unknown as BackendRow | undefined) ?? null);

export const backendNameTaken = (sql: Db, workspaceId: string, name: string) =>
  Effect.map(sql`select 1 from backend where workspace_id = ${workspaceId} and name = ${name}`, (rows) => rows.length > 0);

export const insertBackend = (
  sql: Db,
  workspaceId: string,
  input: { id: string; name: string; type: BackendType; config: Record<string, unknown>; enabled: boolean },
) =>
  sql`insert into backend (id, workspace_id, name, type, config, enabled)
    values (${input.id}, ${workspaceId}, ${input.name}, ${input.type}, ${JSON.stringify(input.config)}::jsonb, ${input.enabled})`;

export const updateBackendRow = (sql: Db, workspaceId: string, id: string, patch: { name?: string; enabled?: boolean; config?: Record<string, unknown> }) =>
  Effect.map(
    sql`update backend set
      name = coalesce(${patch.name ?? null}, name),
      enabled = coalesce(${patch.enabled ?? null}, enabled),
      config = coalesce(${patch.config ? sql`${JSON.stringify(patch.config)}::jsonb` : sql`null`}::jsonb, config),
      updated_at = ${new Date()}
    where workspace_id = ${workspaceId} and id = ${id}
    returning *`,
    (rows) => (rows[0] as unknown as BackendRow | undefined) ?? null,
  );

export const deleteBackendRow = (sql: Db, workspaceId: string, id: string) => sql`delete from backend where workspace_id = ${workspaceId} and id = ${id}`;

export const backendInUseBy = (sql: Db, id: string) =>
  Effect.map(
    sql`select name from virtual_storage where backend_id = ${id} limit 1`,
    (rows) => (rows[0] as unknown as { name: string } | undefined)?.name ?? null,
  );

// --- virtual storages ----------------------------------------------------------------------------------------

export const listStorages = (sql: Db, workspaceId: string) =>
  Effect.map(sql`select * from virtual_storage where workspace_id = ${workspaceId} order by name`, (rows) => rows as unknown as VirtualStorageRow[]);

export const getStorage = (sql: Db, workspaceId: string, id: string) =>
  Effect.map(
    sql`select * from virtual_storage where workspace_id = ${workspaceId} and id = ${id}`,
    (rows) => (rows[0] as unknown as VirtualStorageRow | undefined) ?? null,
  );

/** Workspace-independent lookup for the credential-scoped S3 surface. */
export const getStorageById = (sql: Db, id: string) =>
  Effect.map(sql`select * from virtual_storage where id = ${id}`, (rows) => (rows[0] as unknown as VirtualStorageRow | undefined) ?? null);

export const listEntriesLike = (sql: Db, vsId: string, prefix: string) =>
  Effect.map(sql`select * from entry where virtual_storage_id = ${vsId} and deleted_at is null and path like ${`${prefix}%`} order by path`, (rows) =>
    (rows as unknown as EntryRow[]).map(rowToEntry),
  );

export const storageNameTaken = (sql: Db, workspaceId: string, name: string, exceptId?: string) =>
  Effect.map(
    sql`select 1 from virtual_storage where workspace_id = ${workspaceId} and name = ${name} ${exceptId ? sql`and id <> ${exceptId}` : sql``}`,
    (rows) => rows.length > 0,
  );

export const prefixTakenBy = (sql: Db, backendId: string, prefix: string) =>
  Effect.map(
    sql`select name from virtual_storage where backend_id = ${backendId} and prefix = ${prefix} limit 1`,
    (rows) => (rows[0] as unknown as { name: string } | undefined)?.name ?? null,
  );

export const insertStorage = (sql: Db, workspaceId: string, input: { id: string; backendId: string; name: string; prefix: string }) =>
  sql`insert into virtual_storage (id, workspace_id, backend_id, name, prefix) values (${input.id}, ${workspaceId}, ${input.backendId}, ${input.name}, ${input.prefix})`;

export const insertConsoleBackend = (
  sql: Db,
  workspaceId: string,
  input: { id: string; name: string; type: BackendType; config: Record<string, unknown>; enabled: boolean },
) =>
  sql`insert into backend (id, workspace_id, name, type, config, enabled)
    values (${input.id}, ${workspaceId}, ${input.name}, ${input.type}, ${JSON.stringify(input.config)}::jsonb, ${input.enabled})
    on conflict (id) do nothing`;

export const insertConsoleStorage = (sql: Db, workspaceId: string, input: { id: string; backendId: string; name: string; prefix: string }) =>
  sql`insert into virtual_storage (id, workspace_id, backend_id, name, prefix) values (${input.id}, ${workspaceId}, ${input.backendId}, ${input.name}, ${input.prefix}) on conflict (id) do nothing`;

export const renameStorage = (sql: Db, workspaceId: string, id: string, name: string) =>
  sql`update virtual_storage set name = ${name}, updated_at = ${new Date()} where workspace_id = ${workspaceId} and id = ${id}`;

/** Removes the virtual storage and everything referencing it (entries, keys, shares, overrides). */
export const deleteStorageCascade = (sql: Db, id: string) =>
  Effect.all(
    [
      sql`delete from entry where virtual_storage_id = ${id}`,
      sql`delete from access_key where virtual_storage_id = ${id}`,
      sql`delete from share_link where virtual_storage_id = ${id}`,
      sql`delete from app_override where virtual_storage_id = ${id}`,
      sql`delete from virtual_storage where id = ${id}`,
    ],
    { discard: true },
  );

export const storageUsage = (sql: Db, vsId: string): Effect.Effect<StorageUsage, SqlError> =>
  Effect.map(
    sql`select type, coalesce(sum(size), 0) as used, count(*) as count from entry where virtual_storage_id = ${vsId} and deleted_at is null group by type`,
    (rows) => {
      const result: StorageUsage = { used: 0, files: 0, folders: 0 };
      for (const row of rows as unknown as Array<{ type: string; used: string | number; count: string | number }>) {
        if (row.type === "file") {
          result.used += Number(row.used);
          result.files = Number(row.count);
        } else result.folders = Number(row.count);
      }
      return result;
    },
  );

// --- default virtual storage for app files (a `__default__` row in app_override) ------------------------------

export const getDefaultStorageId = (sql: Db, workspaceId: string) =>
  Effect.gen(function* () {
    const rows = yield* sql`select virtual_storage_id from app_override where workspace_id = ${workspaceId} and app_id = ${DEFAULT_SENTINEL}`;
    const id = (rows[0] as unknown as { virtual_storage_id: string } | undefined)?.virtual_storage_id ?? null;
    if (id && !(yield* getStorage(sql, workspaceId, id))) return null; // stale default (storage deleted)
    return id;
  });

export const setDefaultStorageId = (sql: Db, workspaceId: string, id: string | null) => setOverride(sql, workspaceId, DEFAULT_SENTINEL, id);

const DEFAULT_SENTINEL = "__default__";

// --- app overrides ------------------------------------------------------------------------------------------

export const listOverrides = (sql: Db, workspaceId: string) =>
  Effect.map(
    sql`select * from app_override where workspace_id = ${workspaceId} and app_id <> ${DEFAULT_SENTINEL} order by app_id`,
    (rows) => rows as unknown as AppOverrideRow[],
  );

export const getOverride = (sql: Db, workspaceId: string, appId: string) =>
  Effect.map(
    sql`select * from app_override where workspace_id = ${workspaceId} and app_id = ${appId}`,
    (rows) => (rows[0] as unknown as AppOverrideRow | undefined) ?? null,
  );

export const setOverride = (sql: Db, workspaceId: string, appId: string, storageId: string | null) =>
  Effect.gen(function* () {
    const existing = yield* getOverride(sql, workspaceId, appId);
    if (storageId) {
      if (existing) yield* sql`update app_override set virtual_storage_id = ${storageId} , updated_at = ${new Date()} where id = ${existing.id}`;
      else yield* sql`insert into app_override (id, workspace_id, app_id, virtual_storage_id) values (${ulid()}, ${workspaceId}, ${appId}, ${storageId})`;
    } else if (existing) yield* sql`delete from app_override where id = ${existing.id}`;
  });

// --- access keys --------------------------------------------------------------------------------------------

export const listAccessKeys = (sql: Db, storageId: string, workspaceId: string) =>
  Effect.map(
    sql`select * from access_key where virtual_storage_id = ${storageId} and workspace_id = ${workspaceId} order by created_at`,
    (rows) => rows as unknown as AccessKeyRow[],
  );

export const findAccessKey = (sql: Db, storageId: string, accessKeyId: string) =>
  Effect.map(
    sql`select * from access_key where virtual_storage_id = ${storageId} and access_key_id = ${accessKeyId}`,
    (rows) => (rows[0] as unknown as AccessKeyRow | undefined) ?? null,
  );

export const touchAccessKey = (sql: Db, id: string) => sql`update access_key set last_used_at = ${new Date()} where id = ${id}`;

export const insertAccessKey = (
  sql: Db,
  input: { id: string; workspaceId: string; storageId: string; accessKeyId: string; secretHash: string; label: string },
) =>
  sql`insert into access_key (id, workspace_id, virtual_storage_id, access_key_id, secret_hash, label)
    values (${input.id}, ${input.workspaceId}, ${input.storageId}, ${input.accessKeyId}, ${input.secretHash}, ${input.label})`;

export const deleteAccessKeyRow = (sql: Db, storageId: string, id: string) =>
  sql`delete from access_key where virtual_storage_id = ${storageId} and id = ${id}`;

// --- share links ---------------------------------------------------------------------------------------------

export const listShares = (sql: Db, storageId: string) =>
  Effect.map(
    sql`select s.id, s.token, s.expires_at, s.created_at, e.path from share_link s join entry e on e.id = s.entry_id where s.virtual_storage_id = ${storageId} order by s.created_at desc`,
    (rows) =>
      (rows as unknown as ShareRow[]).map((r) => ({
        id: r.id,
        token: r.token,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        path: (r as any).path as string,
        expiresAt: iso(r.expires_at),
        createdAt: iso(r.created_at)!,
      })),
  );

export const getShareByToken = (sql: Db, token: string) =>
  Effect.map(sql`select * from share_link where token = ${token}`, (rows) => (rows[0] as unknown as ShareRow | undefined) ?? null);

export const insertShare = (sql: Db, input: { id: string; workspaceId: string; storageId: string; entryId: string; token: string; expiresAt: Date | null }) =>
  sql`insert into share_link (id, workspace_id, virtual_storage_id, entry_id, token, expires_at)
    values (${input.id}, ${input.workspaceId}, ${input.storageId}, ${input.entryId}, ${input.token}, ${input.expiresAt})`;

export const deleteShare = (sql: Db, storageId: string, token: string) =>
  sql`delete from share_link where virtual_storage_id = ${storageId} and token = ${token}`;
