import { Buffer } from "node:buffer";
import { Effect } from "effect";
import { ulid } from "ulid";
import { driverFromRawConfig } from "./storage/registry.js";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import type { HostError } from "@twodb/plugin-protocol";
import type { SqlError } from "@effect/sql/SqlError";
import * as D from "./domain.js";
import { badRequest, decode, fail, notFound, safe } from "./errors.js";
import * as repo from "./repository.js";
import { PluginId, scope } from "./scope.js";
import { randomSecret, sha256Hex } from "./secrets.js";
import * as store from "./store.js";
import { ensureConsoleStorage } from "./console-storage.js";
import { DEFAULT_APP_SENTINEL } from "./domain.js";
import { joinPath, normalizePath } from "./storage/driver.js";
import { consoleS3Config, decryptConfig, driverFor, encryptConfig, invalidateDriver, isConsoleS3Config } from "./storage/registry.js";

const ok = { ok: true as const };
type Db = repo.Db;

/** File bytes ride inside JSON as base64 (the console's plugin RPC is JSON-only). */
const bytesOf = (contentBase64: string): Effect.Effect<Buffer, HostError> =>
  Effect.suspend(() => {
    const buf = Buffer.from(contentBase64, "base64");
    return buf.length === 0 && contentBase64.length > 0 ? badRequest("invalid_input", "contentBase64 is not valid base64") : Effect.succeed(buf);
  });

const resolveStorage = store.resolveStorage;

const contentOf = (body: Buffer, contentType: string, entry: D.Entry): D.FileContent => ({
  contentBase64: body.toString("base64"),
  contentType,
  size: body.length,
  name: entry.name,
  etag: entry.etag,
});

const newId = () => ulid();
/** App folder names: the app id lowercased, with anything but [a-z0-9-_] collapsed into "-". */
const appFolderId = (appId: string) =>
  appId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-");
/** Files above this size are not returned through the JSON RPC channel (download them via the S3 surface instead). */
const MAX_RPC_FILE_BYTES = 32 * 1024 * 1024;

/** Validates a raw config and (unless skipped) probes the backend; the caller disposes the driver. */
const validateAndTest = (type: "s3" | "local", config: Record<string, unknown>, skipTest: boolean, backendId?: string) =>
  Effect.flatMap(driverFromRawConfig(type, config, backendId), (built) =>
    skipTest
      ? Effect.succeed(built)
      : Effect.as(
          Effect.flatMap(built.driver.test(), () => Effect.void),
          built,
        ),
  );

/** Storage row (workspace-scoped) → not_found. */
const requireStorage = (sql: Db, workspaceId: string, storageId: string) =>
  Effect.flatMap(repo.getStorage(sql, workspaceId, storageId), (vs) => (vs ? Effect.succeed(vs) : notFound("storage")));

export const handlers = {
  // --- tree (sidebar) ---------------------------------------------------------------------------------------

  "backends.list": () =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        yield* ensureConsoleStorage(sql, workspaceId);
        const backends = yield* repo.listBackends(sql, workspaceId);
        const storages = yield* repo.listStorages(sql, workspaceId);
        const defaultId = yield* repo.getDefaultStorageId(sql, workspaceId);
        const out = [];
        for (const vs of storages) out.push(repo.rowToStorage(vs, defaultId, yield* repo.storageUsage(sql, vs.id)));
        return { backends, storages: out };
      }),
    ),

  "backends.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.CreateBackendInput, input);
        const name = body.name.trim().toLowerCase();
        if (!name) return yield* badRequest("invalid_input", "name is required");
        if (yield* repo.backendNameTaken(sql, workspaceId, name)) return yield* fail("name_taken", "a backend with that name already exists");
        // S3 is provisioned by the console for this workspace. Local paths retain their explicit config.
        const id = ulid();
        const config = body.type === "s3" ? consoleS3Config(id) : body.config;
        const built = yield* validateAndTest(body.type, config, body.skipTest, id);
        yield* Effect.sync(() => built.destroy());
        const encrypted = yield* encryptConfig(config, id);
        yield* repo.insertBackend(sql, workspaceId, { id, name, type: body.type, config: encrypted, enabled: body.enabled });
        const row = yield* repo.getBackend(sql, workspaceId, id);
        if (!row) return yield* fail("twodrive_failed", "backend was not stored");
        return repo.rowToBackend(row);
      }),
    ),

  "backends.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.UpdateBackendInput, input);
        const existing = yield* repo.getBackend(sql, workspaceId, body.id);
        if (!existing) return yield* notFound("backend");
        const patch: { name?: string; enabled?: boolean; config?: Record<string, unknown> } = {};
        if (body.name !== undefined) {
          const name = body.name.trim().toLowerCase();
          if (!name) return yield* badRequest("invalid_input", "name is required");
          const dupe = yield* repo.backendNameTaken(sql, workspaceId, name);
          if (dupe && name !== existing.name) return yield* fail("name_taken", "a backend with that name already exists");
          patch.name = name;
        }
        if (body.enabled !== undefined) patch.enabled = body.enabled;
        const configPatch = body.config;
        if (configPatch !== undefined) {
          if (existing.type === "s3") {
            const legacyKeys = ["endpoint", "region", "bucket", "accessKeyId", "secretAccessKey", "forcePathStyle"];
            const hasLegacyFields = legacyKeys.some((key) => key in configPatch);
            const migrateToConsole = configPatch.provider === "console";
            if (migrateToConsole && hasLegacyFields) return yield* badRequest("invalid_input", "console s3 does not accept connection credentials");
            if (configPatch.provider !== undefined && !migrateToConsole) return yield* badRequest("invalid_input", "invalid s3 provider");
            if (migrateToConsole || isConsoleS3Config(existing.config)) {
              if (isConsoleS3Config(existing.config) && hasLegacyFields)
                return yield* badRequest("invalid_input", "console-managed s3 has no editable connection config");
              const config = consoleS3Config(existing.id);
              const built = yield* validateAndTest("s3", config, false, existing.id);
              yield* Effect.sync(() => built.destroy());
              patch.config = config;
            } else {
              // Legacy S3 remains external unless {provider:"console"} explicitly requests migration.
              const next: Record<string, unknown> = { ...existing.config };
              for (const [key, value] of Object.entries(configPatch)) if (key !== "secretAccessKey") next[key] = value;
              const newSecret = typeof configPatch.secretAccessKey === "string" ? configPatch.secretAccessKey.trim() : "";
              const plaintext: Record<string, unknown> = { ...next };
              if (newSecret) plaintext.secretAccessKey = newSecret;
              else plaintext.secretAccessKey = yield* decryptConfig(existing.config, existing.id).pipe(Effect.map((c) => String(c.secretAccessKey ?? "")));
              const built = yield* validateAndTest("s3", plaintext, false, existing.id);
              yield* Effect.sync(() => built.destroy());
              if (newSecret) {
                const encrypted = yield* encryptConfig(plaintext, existing.id);
                next.secretAccessKey = encrypted.secretAccessKey;
              }
              patch.config = next;
            }
          } else {
            // Local paths keep their existing partial-update and pre-save reachability check.
            const next: Record<string, unknown> = { ...existing.config };
            for (const [key, value] of Object.entries(configPatch)) next[key] = value;
            const built = yield* validateAndTest("local", next, false, existing.id);
            yield* Effect.sync(() => built.destroy());
            patch.config = next;
          }
        }
        yield* invalidateDriver(existing.id);
        const updated = yield* repo.updateBackendRow(sql, workspaceId, body.id, patch);
        if (!updated) return yield* notFound("backend");
        return repo.rowToBackend(updated);
      }),
    ),

  "backends.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.IdInput, input);
        const existing = yield* repo.getBackend(sql, workspaceId, body.id);
        if (!existing) return yield* notFound("backend");
        const inUseBy = yield* repo.backendInUseBy(sql, body.id);
        if (inUseBy) return yield* fail("in_use", `virtual storage "${inUseBy}" still lives on this backend`);
        yield* invalidateDriver(body.id);
        yield* repo.deleteBackendRow(sql, workspaceId, body.id);
        return ok;
      }),
    ),

  "backends.test": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.IdInput, input);
        const existing = yield* repo.getBackend(sql, workspaceId, body.id);
        if (!existing) return yield* notFound("backend");
        const driver = yield* driverFor(existing);
        const result = yield* driver.test().pipe(
          Effect.map(() => ({ ok: true as const })),
          Effect.catchAll((error: HostError) => Effect.succeed({ ok: false as const, error: error.message })),
        );
        return result;
      }),
    ),

  // --- virtual storages --------------------------------------------------------------------------------------

  "storages.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.CreateStorageInput, input);
        const name = body.name.trim();
        if (!name) return yield* badRequest("invalid_input", "name is required");
        // Without a backend id, new drives use Console-managed storage.
        const backendId = body.backendId || (yield* ensureConsoleStorage(sql, workspaceId)).backendId;
        const backend = yield* repo.getBackend(sql, workspaceId, backendId);
        if (!backend || !backend.enabled) return yield* badRequest("invalid_input", "backend not found or disabled");
        if (yield* repo.storageNameTaken(sql, workspaceId, name)) return yield* fail("name_taken", "a virtual storage with that name already exists");
        const prefix = body.prefix ? yield* normalizePath(body.prefix) : name.toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
        if (!prefix) return yield* badRequest("invalid_input", "prefix is required");
        const prefixOwner = yield* repo.prefixTakenBy(sql, backend.id, prefix);
        if (prefixOwner) return yield* fail("name_taken", `prefix "${prefix}" is already used by "${prefixOwner}" on this backend`);
        const id = newId();
        yield* repo.insertStorage(sql, workspaceId, { id, backendId: backend.id, name, prefix });
        if (body.setAsDefault) yield* repo.setDefaultStorageId(sql, workspaceId, id);
        if (backend.enabled) {
          const driver = yield* driverFor(backend);
          if (driver.mkdir) yield* driver.mkdir(prefix).pipe(Effect.catchAll(() => Effect.void));
        }
        const row = yield* repo.getStorage(sql, workspaceId, id);
        if (!row) return yield* fail("twodrive_failed", "virtual storage was not stored");
        return repo.rowToStorage(row, yield* repo.getDefaultStorageId(sql, workspaceId), { used: 0, files: 0, folders: 0 });
      }),
    ),

  "storages.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.UpdateStorageInput, input);
        const existing = yield* repo.getStorage(sql, workspaceId, body.id);
        if (!existing) return yield* notFound("storage");
        if (body.name !== undefined) {
          const name = body.name.trim();
          if (!name) return yield* badRequest("invalid_input", "name is required");
          if (yield* repo.storageNameTaken(sql, workspaceId, name, body.id))
            return yield* fail("name_taken", "a virtual storage with that name already exists");
          yield* repo.renameStorage(sql, workspaceId, body.id, name);
        }
        if (body.setAsDefault === true) yield* repo.setDefaultStorageId(sql, workspaceId, body.id);
        const row = yield* repo.getStorage(sql, workspaceId, body.id);
        if (!row) return yield* notFound("storage");
        return repo.rowToStorage(row, yield* repo.getDefaultStorageId(sql, workspaceId), yield* repo.storageUsage(sql, body.id));
      }),
    ),

  "storages.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.DeleteStorageInput, input);
        const existing = yield* repo.getStorage(sql, workspaceId, body.id);
        if (!existing) return yield* notFound("storage");
        if (body.hardDelete) {
          const resolved = yield* store.resolveStorage(sql, workspaceId, body.id);
          yield* resolved.driver.delPrefix(existing.prefix);
        }
        if ((yield* repo.getDefaultStorageId(sql, workspaceId)) === body.id) yield* repo.setDefaultStorageId(sql, workspaceId, null);
        yield* repo.deleteStorageCascade(sql, body.id);
        return ok;
      }),
    ),

  "storages.setDefault": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.SetDefaultStorageInput, input);
        if (body.id && !(yield* repo.getStorage(sql, workspaceId, body.id))) return yield* notFound("storage");
        yield* repo.setDefaultStorageId(sql, workspaceId, body.id);
        return { id: body.id };
      }),
    ),

  // --- entries (explorer) ------------------------------------------------------------------------------------

  "entries.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.ListEntriesInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        const entries = yield* store.listEntries(sql, body.storageId, { path: body.path, trash: body.trash });
        return { entries };
      }),
    ),

  "folders.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.CreateFolderInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        return yield* store.createFolder(sql, workspaceId, resolved, body.path);
      }),
    ),

  "entries.upload": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.UploadInput, input);
        const data = yield* bytesOf(body.contentBase64);
        if (data.length === 0) return yield* badRequest("invalid_input", "empty file");
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        return yield* store.putFile(sql, workspaceId, resolved, body.path, data, { mimeType: body.contentType });
      }),
    ),

  "entries.download": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.DownloadInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        const file = yield* store.getFile(sql, resolved, body.path);
        if (file.body.length > MAX_RPC_FILE_BYTES)
          return yield* fail("file_too_large", `file is larger than the ${MAX_RPC_FILE_BYTES / 1024 / 1024} MB UI limit`);
        return contentOf(file.body, file.contentType, file.entry);
      }),
    ),

  "entries.rename": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.RenameInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        const clean = yield* normalizePath(body.path);
        const dest = joinPath(clean.split("/").slice(0, -1).join("/"), body.newName.trim());
        yield* store.moveEntry(sql, workspaceId, resolved, clean, dest);
        const entry = yield* store.getEntry(sql, resolved.vs.id, dest);
        return entry ?? ok;
      }),
    ),

  "entries.move": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.MoveInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        yield* store.moveEntry(sql, workspaceId, resolved, body.from, body.to);
        return ok;
      }),
    ),

  "entries.copy": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.MoveInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        yield* store.copyEntry(sql, workspaceId, resolved, body.from, body.to);
        return ok;
      }),
    ),

  "entries.trash": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.PathsInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        yield* Effect.forEach(body.paths, (path) => store.trashEntry(sql, resolved, path), { discard: true });
        return ok;
      }),
    ),

  "entries.restore": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.IdsInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        yield* Effect.forEach(body.ids, (id) => store.restoreEntry(sql, resolved.vs.id, id), { discard: true });
        return ok;
      }),
    ),

  "entries.purge": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.PathsInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        let deleted = 0;
        for (const path of body.paths) deleted += yield* store.purgeEntry(sql, resolved, path);
        return { ok: true, deleted };
      }),
    ),

  "entries.emptyTrash": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.StorageIdInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        return { ok: true, deleted: yield* store.emptyTrash(sql, resolved) };
      }),
    ),

  "entries.search": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.SearchInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        return { entries: yield* store.searchEntries(sql, body.storageId, body.query, body.limit ?? 200) };
      }),
    ),

  "entries.recent": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.RecentInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        return { entries: yield* store.recentFiles(sql, body.storageId, body.limit) };
      }),
    ),

  // --- share links -------------------------------------------------------------------------------------------

  "shares.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.CreateShareInput, input);
        const resolved = yield* resolveStorage(sql, workspaceId, body.storageId);
        const clean = yield* normalizePath(body.path);
        const entry = yield* store.getEntry(sql, resolved.vs.id, clean);
        if (!entry || entry.deleted || entry.type !== "file") return yield* notFound("entry");
        const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
        if (expiresAt && Number.isNaN(expiresAt.getTime())) return yield* badRequest("invalid_input", "expiresAt is not a date");
        const pluginId = yield* PluginId;
        const token = ulid().toLowerCase();
        yield* repo.insertShare(sql, { id: newId(), workspaceId, storageId: resolved.vs.id, entryId: entry.id, token, expiresAt });
        // Share links are served by the console's API-key gateway (`/apps/<plugin>/…`), like every plugin HTTP
        // route: they are machine links, not public web links.
        return { token, url: `/apps/${pluginId}/shares/${token}`, expiresAt: expiresAt ? expiresAt.toISOString() : null };
      }),
    ),

  "shares.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.StorageIdInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        return { shares: yield* repo.listShares(sql, body.storageId) };
      }),
    ),

  "shares.revoke": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.RevokeShareInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        yield* repo.deleteShare(sql, body.storageId, body.token);
        return ok;
      }),
    ),

  // --- app folders (other plugins' files) -------------------------------------------------------------------

  "overrides.list": () =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const rows = yield* repo.listOverrides(sql, workspaceId);
        return {
          overrides: rows.map((r) => ({ id: r.id, appId: r.app_id, virtualStorageId: r.virtual_storage_id, createdAt: repo.iso(r.created_at)! })),
        };
      }),
    ),

  "overrides.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.SetOverrideInput, input);
        const appId = appFolderId(body.appId);
        if (appId === DEFAULT_APP_SENTINEL) return yield* badRequest("invalid_input", "reserved app id");
        if (body.storageId && !(yield* repo.getStorage(sql, workspaceId, body.storageId))) return yield* notFound("storage");
        yield* repo.setOverride(sql, workspaceId, appId, body.storageId);
        return ok;
      }),
    ),

  "accessKeys.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.StorageIdInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        const rows = yield* repo.listAccessKeys(sql, body.storageId, workspaceId);
        return {
          keys: rows.map((r) => ({
            id: r.id,
            accessKeyId: r.access_key_id,
            label: r.label,
            createdAt: repo.iso(r.created_at)!,
            lastUsedAt: repo.iso(r.last_used_at),
          })),
        };
      }),
    ),

  "accessKeys.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.CreateAccessKeyInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        const id = newId();
        const accessKeyId = `TD${ulid().toLowerCase()}`;
        const secretAccessKey = randomSecret();
        yield* repo.insertAccessKey(sql, {
          id,
          workspaceId,
          storageId: body.storageId,
          accessKeyId,
          secretHash: sha256Hex(secretAccessKey),
          label: body.label.trim(),
        });
        return { id, accessKeyId, secretAccessKey, label: body.label.trim() }; // the secret is returned exactly once
      }),
    ),

  "accessKeys.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.DeleteAccessKeyInput, input);
        yield* requireStorage(sql, workspaceId, body.storageId);
        yield* repo.deleteAccessKeyRow(sql, body.storageId, body.id);
        return ok;
      }),
    ),

  "appFiles.resolve": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppIdInput, input);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        return { appId: appFolderId(body.appId), storageId: resolved.vs.id, storageName: resolved.vs.name, folder: appFolder };
      }),
    ),

  "appFiles.put": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppFilePutInput, input);
        const data = yield* bytesOf(body.contentBase64);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        const fullPath = joinPath(appFolder, yield* normalizePath(body.path));
        const entry = yield* store.putFile(sql, workspaceId, resolved, fullPath, data, { mimeType: body.contentType });
        return { path: body.path, fullPath, storageId: resolved.vs.id, size: entry.size };
      }),
    ),

  "appFiles.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppFilePathInput, input);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        const file = yield* store.getFile(sql, resolved, joinPath(appFolder, yield* normalizePath(body.path)));
        if (file.body.length > MAX_RPC_FILE_BYTES)
          return yield* fail("file_too_large", `file is larger than the ${MAX_RPC_FILE_BYTES / 1024 / 1024} MB RPC limit`);
        return contentOf(file.body, file.contentType, file.entry);
      }),
    ),

  "appFiles.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppFileListInput, input);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        const base = joinPath(appFolder, yield* normalizePath(body.path));
        const rows = body.recursive ? yield* store.listDeep(sql, resolved.vs.id, base) : yield* store.listEntries(sql, resolved.vs.id, { path: base });
        const n = base.length + 1;
        const files: D.AppFile[] = rows.map((r) => ({ path: r.path.slice(n), type: r.type, size: r.size, updatedAt: r.updatedAt }));
        return { entries: files };
      }),
    ),

  "appFiles.move": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppFileMoveInput, input);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        const from = joinPath(appFolder, yield* normalizePath(body.path));
        const to = joinPath(appFolder, yield* normalizePath(body.to));
        yield* store.moveEntry(sql, workspaceId, resolved, from, to);
        return { path: body.to, fullPath: to };
      }),
    ),

  "appFiles.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const { workspaceId } = yield* scope;
        const body = yield* decode(D.AppFilePathInput, input);
        const { resolved, appFolder } = yield* store.resolveAppStorage(sql, workspaceId, appFolderId(body.appId));
        yield* store.trashEntry(sql, resolved, joinPath(appFolder, yield* normalizePath(body.path)));
        return ok;
      }),
    ),
} as const;
