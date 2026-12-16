import { createHash } from "node:crypto";
import { ulid } from "ulid";
import { Effect } from "effect";
import { CurrentInvocation, PluginClient, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
import type { SqlError } from "@effect/sql/SqlError";
import type { HostError } from "@twodb/plugin-protocol";
import { DEFAULT_APP_SENTINEL, type Entry, type EntryType, type PreviewType } from "./domain.js";
import { fail, notFound } from "./errors.js";
import * as repo from "./repository.js";
import { Secrets } from "./secrets.js";
import { joinPath, normalizePath, pathSegments, previewTypeFor, guessMime, type StorageDriver } from "./storage/driver.js";
import { driverFor } from "./storage/registry.js";
import { ensureConsoleStorage } from "./console-storage.js";

// The store: every operation resolves a virtual storage, maps its prefix onto the backend driver, and keeps
// `entry` (the central table — the source of truth) in sync. Folder rows are tracked eagerly (ancestor chain),
// exactly like the legacy store.

export interface Resolved {
  vs: repo.VirtualStorageRow;
  backend: repo.BackendRow;
  driver: StorageDriver;
}

/** Virtual storage by id or name, with its (enabled) backend's driver. */
export const resolveStorage = (sql: SqlClient, workspaceId: string, ref: string): Effect.Effect<Resolved, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const rows =
      yield* sql`select vs.*, b.id as b_id, b.workspace_id as b_workspace_id, b.name as b_name, b.type as b_type, b.config as b_config, b.enabled as b_enabled,
      b.created_at as b_created_at, b.updated_at as b_updated_at
      from virtual_storage vs join backend b on b.id = vs.backend_id
      where vs.workspace_id = ${workspaceId} and (vs.id = ${ref} or vs.name = ${ref}) and b.enabled = true`;
    const row = rows[0] as unknown as
      | (repo.VirtualStorageRow & {
          b_id: string;
          b_workspace_id: string;
          b_name: string;
          b_type: "s3" | "local";
          b_config: Record<string, unknown>;
          b_enabled: boolean;
          b_created_at: Date | string;
          b_updated_at: Date | string;
        })
      | undefined;
    if (!row) return yield* notFound("storage");
    const backend: repo.BackendRow = {
      id: row.b_id,
      workspace_id: row.b_workspace_id,
      name: row.b_name,
      type: row.b_type,
      config: row.b_config,
      enabled: row.b_enabled,
      created_at: row.b_created_at,
      updated_at: row.b_updated_at,
    };
    const driver = yield* driverFor(backend);
    const { b_id: _i, b_workspace_id: _w, b_name: _n, b_type: _t, b_config: _c, b_enabled: _e, b_created_at: _cc, b_updated_at: _u, ...vs } = row;
    return { vs: vs as repo.VirtualStorageRow, backend, driver };
  });

/** The storage a caller app's files live in: per-app override → workspace default. */
export const resolveAppStorage = (
  sql: SqlClient,
  workspaceId: string,
  appId: string,
): Effect.Effect<{ resolved: Resolved; appFolder: string }, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const override = yield* repo.getOverride(sql, workspaceId, appId);
    const vsId =
      override?.virtual_storage_id ?? (yield* repo.getDefaultStorageId(sql, workspaceId)) ?? (yield* ensureConsoleStorage(sql, workspaceId)).storageId;
    if (!vsId) return yield* fail("no_default_storage", "no default virtual storage is set and the app has no override");
    const resolved = yield* resolveStorage(sql, workspaceId, vsId).pipe(
      Effect.catchAll(() => fail("no_default_storage", "the configured virtual storage is unavailable")),
    );
    const appFolder = appId.toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
    return { resolved, appFolder };
  });

/** Backend-absolute key for an entry path inside a virtual storage. */
export const backendKey = (vs: { prefix: string }, path: string): string => joinPath(vs.prefix, path);

export type DriverServices = Secrets | PluginClient | CurrentInvocation;

// --- entry tracking ------------------------------------------------------------------------------------------

interface TrackInput {
  type: EntryType;
  size: number;
  mimeType: string | null;
  etag: string | null;
}

/** Inserts or revives the entry at `path` (a trashed row at the same path is reused). Returns the entry. */
const upsertEntry = (sql: SqlClient, workspaceId: string, vsId: string, path: string, input: TrackInput) =>
  Effect.gen(function* () {
    const now = new Date();
    const preview: PreviewType | null = input.type === "file" ? previewTypeFor(input.mimeType, path) : null;
    const size = input.type === "file" ? input.size : 0;
    yield* sql`insert into entry (id, workspace_id, virtual_storage_id, path, type, size, mime_type, preview_type, etag, created_at, updated_at)
      values (${ulid()}, ${workspaceId}, ${vsId}, ${path}, ${input.type}, ${size}, ${input.mimeType}, ${preview}, ${input.etag}, ${now}, ${now})
      on conflict (virtual_storage_id, path) do update set
        type = excluded.type, size = excluded.size, mime_type = excluded.mime_type, preview_type = excluded.preview_type,
        etag = excluded.etag, deleted_at = null, original_path = null, updated_at = excluded.updated_at`;
    return yield* getEntry(sql, vsId, path);
  });

/** Upserts folder entries for every prefix of `segments`. */
const trackFolderChain = (sql: SqlClient, workspaceId: string, vsId: string, segments: string[]) =>
  Effect.forEach(
    segments.map((_, i) => segments.slice(0, i + 1).join("/")),
    (prefix) => upsertEntry(sql, workspaceId, vsId, prefix, { type: "folder", size: 0, mimeType: null, etag: null }),
    { discard: true },
  );

export const getEntry = (sql: SqlClient, vsId: string, path: string): Effect.Effect<Entry | null, SqlError> =>
  Effect.map(sql`select * from entry where virtual_storage_id = ${vsId} and path = ${path}`, (rows) => {
    const row = rows[0] as unknown as repo.EntryRow | undefined;
    return row ? repo.rowToEntry(row) : null;
  });

export const getEntryById = (sql: SqlClient, id: string): Effect.Effect<Entry | null, SqlError> =>
  Effect.map(sql`select * from entry where id = ${id}`, (rows) => {
    const row = rows[0] as unknown as repo.EntryRow | undefined;
    return row ? repo.rowToEntry(row) : null;
  });

// --- public operations ---------------------------------------------------------------------------------------

/** Lists direct children of a folder (one level), or every trashed entry when `trash`. */
export const listEntries = (sql: SqlClient, vsId: string, opts: { path?: string; trash?: boolean } = {}): Effect.Effect<Entry[], HostError | SqlError> =>
  Effect.gen(function* () {
    if (opts.trash) {
      const rows = yield* sql`select * from entry where virtual_storage_id = ${vsId} and deleted_at is not null order by path`;
      return (rows as unknown as repo.EntryRow[]).map(repo.rowToEntry);
    }
    const folder = yield* normalizePath(opts.path ?? "");
    // Direct children: one more segment than the folder, no deeper.
    const parent = folder ? `${folder}/` : "";
    const rows = yield* sql`select * from entry
      where virtual_storage_id = ${vsId} and deleted_at is null
        and path like ${`${parent}%`}
        and path <> ${folder}
        and position('/' in substr(path, ${parent.length + 1})) = 0
      order by path`;
    return (rows as unknown as repo.EntryRow[]).map(repo.rowToEntry);
  });

/** Every live entry under a folder, recursively (relative paths are the caller's concern). */
export const listDeep = (sql: SqlClient, vsId: string, folder: string): Effect.Effect<Entry[], SqlError> =>
  Effect.map(sql`select * from entry where virtual_storage_id = ${vsId} and deleted_at is null and path like ${`${folder}/%`} order by path`, (rows) =>
    (rows as unknown as repo.EntryRow[]).map(repo.rowToEntry),
  );

export interface PutOptions {
  mimeType?: string;
  /** Skip ancestor-folder tracking when the caller already did it. */
  skipFolders?: boolean;
}

export const putFile = (
  sql: SqlClient,
  workspaceId: string,
  resolved: Resolved,
  path: string,
  data: Buffer,
  opts: PutOptions = {},
): Effect.Effect<Entry, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const clean = yield* normalizePath(path);
    if (!clean) return yield* fail("invalid_path", "file path required");
    const mimeType = opts.mimeType ?? guessMime(clean);
    yield* resolved.driver.put(backendKey(resolved.vs, clean), data, mimeType);
    const etag = createHash("sha256").update(data).digest("hex").slice(0, 32);
    if (!opts.skipFolders) yield* trackFolderChain(sql, workspaceId, resolved.vs.id, clean.split("/").slice(0, -1));
    const entry = yield* upsertEntry(sql, workspaceId, resolved.vs.id, clean, { type: "file", size: data.length, mimeType, etag });
    if (!entry) return yield* notFound("entry");
    return entry;
  });

export interface FileBody {
  entry: Entry;
  body: Buffer;
  contentType: string;
}

export const getFile = (
  sql: SqlClient,
  resolved: Resolved,
  path: string,
  opts: { includeTrashed?: boolean } = {},
): Effect.Effect<FileBody, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const clean = yield* normalizePath(path);
    const entry = yield* getEntry(sql, resolved.vs.id, clean);
    if (!entry || entry.type !== "file") return yield* notFound("file");
    if (entry.deleted && !opts.includeTrashed) return yield* notFound("file");
    const res = yield* resolved.driver.get(backendKey(resolved.vs, clean));
    return { entry, body: res.body, contentType: res.contentType ?? entry.mimeType ?? "application/octet-stream" };
  });

export const createFolder = (
  sql: SqlClient,
  workspaceId: string,
  resolved: Resolved,
  path: string,
): Effect.Effect<Entry, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const clean = yield* normalizePath(path);
    if (!clean) return yield* fail("invalid_path", "folder path required");
    const segments = yield* pathSegments(clean);
    yield* trackFolderChain(sql, workspaceId, resolved.vs.id, segments);
    if (resolved.driver.mkdir) yield* resolved.driver.mkdir(backendKey(resolved.vs, clean)).pipe(Effect.catchAll(() => Effect.void));
    const entry = yield* getEntry(sql, resolved.vs.id, clean);
    if (!entry) return yield* notFound("entry");
    return entry;
  });

/** Soft-deletes an entry; a folder takes its descendants with it (each row keeps its original path). */
export const trashEntry = (sql: SqlClient, resolved: Resolved, path: string): Effect.Effect<void, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const clean = yield* normalizePath(path);
    const entry = yield* getEntry(sql, resolved.vs.id, clean);
    if (!entry || entry.deleted) return yield* notFound("entry");
    const now = new Date();
    if (entry.type === "folder") {
      yield* sql`update entry set deleted_at = ${now}, original_path = null where virtual_storage_id = ${resolved.vs.id} and path like ${`${clean}/%`}`;
    }
    yield* sql`update entry set deleted_at = ${now}, original_path = ${entry.path} where id = ${entry.id}`;
  });

export const restoreEntry = (sql: SqlClient, vsId: string, entryId: string): Effect.Effect<void, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const entry = yield* getEntryById(sql, entryId);
    if (!entry || !entry.deleted) return yield* notFound("entry");
    if (vsId && !(yield* sql`select 1 from entry where id = ${entry.id} and virtual_storage_id = ${vsId}`)) return yield* notFound("entry");
    if (entry.type === "folder") {
      // Only descendants trashed together with it (same deleted_at) — one trashed earlier stays trashed.
      const rows = yield* sql`select deleted_at from entry where id = ${entry.id}`;
      const deletedAt = (rows[0] as unknown as { deleted_at: Date | string }).deleted_at;
      yield* sql`update entry set deleted_at = null, original_path = null
        where virtual_storage_id = ${vsId} and path like ${`${entry.originalPath ?? entry.path}/%`} and deleted_at = ${deletedAt}`;
    }
    yield* sql`update entry set deleted_at = null, original_path = null, updated_at = ${new Date()} where id = ${entry.id}`;
  });

/** Hard-deletes an entry (trashed or not) from table + backend. */
export const purgeEntry = (sql: SqlClient, resolved: Resolved, path: string): Effect.Effect<number, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const clean = yield* normalizePath(path);
    const entry = yield* getEntry(sql, resolved.vs.id, clean);
    if (!entry) return 0;
    let count = 1;
    if (entry.type === "folder") {
      const descendants = yield* sql`select id from entry where virtual_storage_id = ${resolved.vs.id} and path like ${`${clean}/%`}`;
      count = descendants.length + 1;
      yield* resolved.driver.delPrefix(backendKey(resolved.vs, clean));
    } else {
      yield* resolved.driver.del(backendKey(resolved.vs, clean));
    }
    yield* sql`delete from entry where virtual_storage_id = ${resolved.vs.id} and (path = ${clean} or path like ${`${clean}/%`})`;
    return count;
  });

export const emptyTrash = (sql: SqlClient, resolved: Resolved): Effect.Effect<number, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const rows = yield* sql`select path, original_path from entry where virtual_storage_id = ${resolved.vs.id} and deleted_at is not null`;
    let count = 0;
    const handled = new Set<string>();
    for (const row of rows as unknown as Array<{ path: string; original_path: string | null }>) {
      const path = row.original_path ?? row.path;
      if (handled.has(path)) continue;
      handled.add(path);
      count += yield* purgeEntry(sql, resolved, path);
    }
    return count;
  });

export const moveEntry = (
  sql: SqlClient,
  workspaceId: string,
  resolved: Resolved,
  from: string,
  to: string,
): Effect.Effect<void, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const fromClean = yield* normalizePath(from);
    const toClean = yield* normalizePath(to);
    if (!fromClean || !toClean) return yield* fail("invalid_path", "source and destination required");
    if (fromClean === toClean) return;
    if (toClean.startsWith(`${fromClean}/`)) return yield* fail("invalid_path", "cannot move a folder into itself");
    const entry = yield* getEntry(sql, resolved.vs.id, fromClean);
    if (!entry || entry.deleted) return yield* notFound("entry");
    const dest = yield* getEntry(sql, resolved.vs.id, toClean);
    if (dest && !dest.deleted) return yield* fail("name_taken", "destination already exists");

    if (entry.type === "file") {
      const { body, contentType } = yield* getFile(sql, resolved, fromClean);
      yield* resolved.driver.put(backendKey(resolved.vs, toClean), body, contentType);
      yield* resolved.driver.del(backendKey(resolved.vs, fromClean));
      yield* trackFolderChain(sql, workspaceId, resolved.vs.id, toClean.split("/").slice(0, -1));
      yield* sql`update entry set path = ${toClean}, preview_type = ${previewTypeFor(entry.mimeType, toClean)}, updated_at = ${new Date()} where id = ${entry.id}`;
    } else {
      const descendants = yield* sql`select * from entry where virtual_storage_id = ${resolved.vs.id} and path like ${`${fromClean}/%`}`;
      for (const desc of descendants as unknown as repo.EntryRow[]) {
        if (desc.type !== "file") continue;
        const res = yield* resolved.driver.get(backendKey(resolved.vs, desc.path));
        yield* resolved.driver.put(backendKey(resolved.vs, `${toClean}/${desc.path.slice(fromClean.length + 1)}`), res.body, desc.mime_type ?? undefined);
      }
      yield* resolved.driver.delPrefix(backendKey(resolved.vs, fromClean));
      yield* trackFolderChain(sql, workspaceId, resolved.vs.id, toClean.split("/").slice(0, -1));
      const n = fromClean.length + 1;
      yield* sql`update entry set path = ${toClean} || substr(path, ${n}), updated_at = ${new Date()} where id = ${entry.id}`;
      yield* sql`update entry set path = ${toClean} || substr(path, ${n}), updated_at = ${new Date()} where virtual_storage_id = ${resolved.vs.id} and path like ${`${fromClean}/%`}`;
    }
  });

export const copyEntry = (
  sql: SqlClient,
  workspaceId: string,
  resolved: Resolved,
  from: string,
  to: string,
): Effect.Effect<void, HostError | SqlError, DriverServices> =>
  Effect.gen(function* () {
    const fromClean = yield* normalizePath(from);
    const toClean = yield* normalizePath(to);
    if (!fromClean || !toClean) return yield* fail("invalid_path", "source and destination required");
    if (fromClean === toClean) return yield* fail("invalid_path", "source and destination are identical");
    if (toClean.startsWith(`${fromClean}/`)) return yield* fail("invalid_path", "cannot copy a folder into itself");
    const entry = yield* getEntry(sql, resolved.vs.id, fromClean);
    if (!entry || entry.deleted) return yield* notFound("entry");
    const dest = yield* getEntry(sql, resolved.vs.id, toClean);
    if (dest && !dest.deleted) return yield* fail("name_taken", "destination already exists");
    if (entry.type === "file") {
      const { body, contentType } = yield* getFile(sql, resolved, fromClean);
      yield* putFile(sql, workspaceId, resolved, toClean, body, { mimeType: contentType });
    } else {
      yield* createFolder(sql, workspaceId, resolved, toClean).pipe(Effect.catchAll(() => Effect.void));
      const descendants = yield* sql`select * from entry where virtual_storage_id = ${resolved.vs.id} and path like ${`${fromClean}/%`}`;
      for (const desc of descendants as unknown as repo.EntryRow[]) {
        if (desc.type !== "file") continue;
        const res = yield* resolved.driver.get(backendKey(resolved.vs, desc.path));
        yield* putFile(sql, workspaceId, resolved, `${toClean}/${desc.path.slice(fromClean.length + 1)}`, res.body, { mimeType: desc.mime_type ?? undefined });
      }
    }
  });

export const renameEntry = (
  sql: SqlClient,
  workspaceId: string,
  resolved: Resolved,
  path: string,
  newName: string,
): Effect.Effect<void, HostError | SqlError, DriverServices> => {
  const dest = joinPath(normalizePathSync(path).split("/").slice(0, -1).join("/"), newName);
  return moveEntry(sql, workspaceId, resolved, path, dest);
};

/** Full-tree search under a virtual storage (path substring, case-insensitive). */
export const searchEntries = (sql: SqlClient, vsId: string, query: string, limit: number): Effect.Effect<Entry[], SqlError> =>
  Effect.map(
    sql`select * from entry where virtual_storage_id = ${vsId} and deleted_at is null and position(lower(${query}) in lower(path)) > 0 order by path limit ${limit}`,
    (rows) => (rows as unknown as repo.EntryRow[]).map(repo.rowToEntry),
  );

export const recentFiles = (sql: SqlClient, vsId: string, limit: number): Effect.Effect<Entry[], SqlError> =>
  Effect.map(
    sql`select * from entry where virtual_storage_id = ${vsId} and type = 'file' and deleted_at is null order by updated_at desc limit ${limit}`,
    (rows) => (rows as unknown as repo.EntryRow[]).map(repo.rowToEntry),
  );

// `normalizePath` is an Effect; the sync twin is safe only for paths already validated upstream.
const normalizePathSync = (rel: string): string => rel.split("/").filter(Boolean).join("/");

export { DEFAULT_APP_SENTINEL };
