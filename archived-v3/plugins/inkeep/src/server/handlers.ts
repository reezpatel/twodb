import { Effect } from "effect";
import { PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { allowsSpace, validSpace, scope } from "./scope.js";
import { badRequest, decode, fail, notFound, safe } from "./errors.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { withAsset, withAssetOf, withAssets } from "./repository.js";
import { withBookmarkAssetUrl, withBookmarkAssetUrls, withPinAssetUrl, withPinAssetUrls } from "./asset-urls.js";
import { fetchMetadata, fetchMetadataOption } from "./lib/fetch.js";
import * as sync from "./sync.js";
import { bookmarkStateHandler } from "./bookmark-state.js";
import { ulid } from "ulid";

/** How long a presigned PUT stays valid: a multi-gigabyte file over a slow link must outlive the URL. Matches the
 * reservation's GC horizon (UPLOAD_TTL_MS), so an abandoned reservation and its URL expire together. */
export const UPLOAD_URL_TTL_SECONDS = 24 * 60 * 60;
/** Most uploaded assets (images/videos) a single pin may hold. */
export const MAX_PIN_ASSETS = 10;
/** How long an upload that was never attached to a pin may sit before GC deletes it (reserved or complete). */
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

const ok = { ok: true as const };

/** Adds a scheme when missing so bare domains work. */
const normalizeUrl = (raw: string): string => {
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

const toDataUri = (bytes: Buffer | null, contentType: string | null): string | null =>
  bytes && contentType ? `data:${contentType};base64,${bytes.toString("base64")}` : null;

/** Guard a caller-supplied Space on writes: it must be within the actor's allowed set and real. */
const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const sc = yield* scope;
    if (!allowsSpace(sc, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    if (!(yield* validSpace(spaceId))) return yield* fail("space_forbidden", "space_forbidden");
    return spaceId;
  });

/** Fetches a pin's URL and stores the outcome (bytes go to plugin object storage). */
const fetchAndApply = (sql: repo.Db, workspaceId: string, pinId: string, url: string, overwriteText: boolean) =>
  Effect.gen(function* () {
    const meta = yield* fetchMetadata(url);
    const client = yield* PluginClient;
    const stored = meta.image || meta.favicon
      ? yield* Effect.forEach(
          [
            { bytes: meta.image, key: repo.pinAssetKey(workspaceId, "image", pinId), type: meta.imageContentType },
            { bytes: meta.favicon, key: repo.pinAssetKey(workspaceId, "favicon", pinId), type: meta.faviconContentType },
          ].filter((a) => a.bytes && a.type),
          (a) => client.storage.put(a.key, a.bytes!, a.type!),
          { concurrency: 2 },
        )
      : [];
    void stored;
    return yield* repo.applyFetch(sql, workspaceId, pinId, { ok: true, overwriteText, ...meta });
  }).pipe(
    Effect.catchAll((error) =>
      Effect.map(
        repo.applyFetch(sql, workspaceId, pinId, { ok: false, error: error.message }),
        (row) => row,
      ) as Effect.Effect<repo.PinRow | null, never, never>,
    ),
  );

export const handlers = {
  // --- boards -----------------------------------------------------------------

  "boards.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.listBoards(yield* PluginDatabase, yield* scope);
      }),
    ),

  "boards.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateBoardInput, input);
        const sc = yield* scope;
        const spaceId = body.spaceId ? yield* requireSpace(body.spaceId) : null;
        return yield* repo.createBoard(yield* PluginDatabase, sc, {
          name: body.name.trim(),
          description: body.description?.trim() || null,
          spaceId,
        });
      }),
    ),

  "boards.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.UpdateBoardInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const spaceId = body.spaceId !== undefined && body.spaceId !== null ? yield* requireSpace(body.spaceId) : body.spaceId;
        if (body.name !== undefined && !body.name.trim()) return yield* badRequest("invalid_input", "name cannot be empty");
        const updated = yield* repo.updateBoard(sql, sc, body.id, {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.description !== undefined ? { description: body.description?.trim() || null } : {}),
          ...(spaceId !== undefined ? { spaceId } : {}),
        });
        if (!updated) return yield* notFound();
        return repo.toBoardDto(updated);
      }),
    ),

  "boards.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.DeleteBoardInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        if (!(yield* repo.deleteBoard(sql, sc, body.id))) return yield* notFound();
        return ok;
      }),
    ),

  // --- pins ---------------------------------------------------------------------

  "pins.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListPinsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const rows = yield* withAssets(sql, sc, yield* repo.listPinRows(sql, sc, body.boardId, body.tag));
        return yield* withPinAssetUrls(rows, rows.map(repo.toPinDto));
      }),
    ),

  "pins.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreatePinInput, input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const uploadIds = [...new Set(body.mediaUploadIds ?? [])];
        const viaUpload = uploadIds.length > 0;
        // A text note (no url, no media) is a pin whose body is `note` — the Android share target
        // creates these for shared plain text.
        const noteOnly = !body.url && !viaUpload && !!body.note?.trim();
        if (!body.url && !viaUpload && !noteOnly) return yield* badRequest("invalid_input", "url, mediaUploadIds or note is required");
        if (uploadIds.length > MAX_PIN_ASSETS) return yield* badRequest("invalid_input", `a pin holds at most ${MAX_PIN_ASSETS} assets`);
        if (!(yield* repo.getBoard(sql, sc, body.boardId))) return yield* notFound();

        // Attach direct uploads in order. The bytes never pass through this plugin — they went straight to
        // object storage on presigned PUTs — so each object itself is the only proof it finished: it must exist
        // with the promised size. Everything is checked BEFORE any row is written, so a bad id leaves no pin.
        const newAssets: repo.NewPinAsset[] = [];
        for (const uploadId of uploadIds) {
          const upload = yield* repo.getUpload(sql, sc, uploadId);
          if (!upload) return yield* badRequest("invalid_input", `unknown or expired upload: ${uploadId}`);
          if (upload.status === "attached") return yield* badRequest("invalid_input", "upload already used");
          yield* verifyUploadedObject(upload);
          newAssets.push({ uploadId: upload.id, key: upload.key, contentType: upload.content_type, size: Number(upload.size), fileName: upload.file_name });
        }

        const url = body.url ? normalizeUrl(body.url) : null;
        const pin = yield* repo.createPin(sql, sc, {
          boardId: body.boardId,
          url,
          note: body.note?.trim() || null,
          assets: newAssets,
          title: body.title?.trim() || null,
          tags: body.tags ? [...body.tags] : undefined,
        });
        // The pin owns the uploads from here on: immune to GC, and `upload.pin_id` points back.
        for (const asset of newAssets) yield* repo.attachUpload(sql, asset.uploadId, pin.id);
        if (!url) {
          // media-only or note-only pin: no fetch lifecycle
          yield* repo.markPinFetched(sql, pin.id);
          const row = yield* withAssetOf(sql, sc, (yield* repo.getPin(sql, sc, pin.id)) ?? pin);
          return yield* withPinAssetUrl(row, repo.toPinDto(row));
        }
        const fetched = (yield* fetchAndApply(sql, sc.workspaceId, pin.id, url, false)) ?? pin;
        const full = yield* withAssetOf(sql, sc, fetched);
        return yield* withPinAssetUrl(full, repo.toPinDto(full));
      }),
    ),

  "uploads.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateUploadInput, input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        // Any file type is accepted: the pin is private to the workspace and the bytes never pass through
        // the plugin (straight to object storage on a presigned PUT). Clients render what they can inline
        // and show everything else as a file tile.
        const contentType = body.contentType.split(";")[0]!.trim() || "application/octet-stream";
        const fileName = body.fileName?.trim().slice(0, 255) || null;
        const id = `upload_${ulid()}`;
        const key = repo.assetKey(sc.workspaceId, "media", `pin-${ulid()}`);
        const expiresAt = new Date(Date.now() + UPLOAD_TTL_MS);
        yield* repo.createUpload(sql, sc, { id, key, contentType, size: body.size, expiresAt, fileName });
        yield* gcExpiredUploads(sql);
        // The client PUTs the bytes straight to object storage (no size cap beyond the host's object limit).
        const presigned = yield* (yield* PluginClient).storage.presignPut(key, body.size, contentType, UPLOAD_URL_TTL_SECONDS);
        return new D.UploadDto({
          uploadId: id,
          contentType,
          size: body.size,
          expiresAt: expiresAt.toISOString(),
          uploadUrl: presigned.url,
          headers: presigned.headers,
        });
      }),
    ),

  "uploads.gc": () =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        return { removed: yield* gcExpiredUploads(sql) };
      }),
    ),

  "uploads.discard": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.DiscardUploadInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const upload = yield* repo.getUpload(sql, sc, body.id);
        if (!upload) return yield* notFound("upload", "unknown upload");
        if (upload.status === "attached") return yield* badRequest("invalid_input", "upload is in use by a pin");
        yield* (yield* PluginClient).storage.delete(upload.key).pipe(Effect.catchAll(() => Effect.void));
        yield* repo.deleteUpload(sql, upload.id);
        return { ok: true as const };
      }),
    ),

  "pins.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.GetPinInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const pin = yield* withAsset(sql, sc, yield* repo.getPin(sql, sc, body.id));
        if (!pin) return yield* notFound();
        return yield* withPinAssetUrl(pin, repo.toPinDto(pin));
      }),
    ),

  "pins.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.UpdatePinInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const existing = yield* repo.getPin(sql, sc, body.id);
        if (!existing) return yield* notFound();
        if (body.boardId && !(yield* repo.getBoard(sql, sc, body.boardId))) return yield* notFound();
        const url = body.url !== undefined ? normalizeUrl(body.url) : undefined;
        const urlChanged = url !== undefined && url !== existing.url;
        const updated = yield* repo.updatePinRow(sql, sc, body.id, {
          ...(body.boardId !== undefined ? { boardId: body.boardId } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(url !== undefined ? { url } : {}),
          ...(body.tags !== undefined ? { tags: [...body.tags] } : {}),
        });
        if (!updated) return yield* notFound();
        const row = yield* withAssetOf(sql, sc, urlChanged && url ? ((yield* fetchAndApply(sql, sc.workspaceId, body.id, url, true)) ?? updated) : updated);
        return yield* withPinAssetUrl(row, repo.toPinDto(row));
      }),
    ),

  "pins.refresh": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.RefreshPinInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const existing = yield* repo.getPin(sql, sc, body.id);
        if (!existing) return yield* notFound();
        if (!existing.url) return yield* badRequest("invalid_input", "pin has no url to refresh");
        const fetched = yield* fetchAndApply(sql, sc.workspaceId, existing.id, existing.url, true);
        const row = yield* withAssetOf(sql, sc, fetched ?? existing);
        return yield* withPinAssetUrl(row, repo.toPinDto(row));
      }),
    ),

  "pins.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.DeletePinInput), input);
        const [sql, sc, client] = yield* Effect.all([PluginDatabase, scope, PluginClient]);
        const pin = yield* withAsset(sql, sc, yield* repo.getPin(sql, sc, body.id));
        if (!pin) return yield* notFound();
        // assets live in plugin object storage; best-effort cleanup, rows cascade regardless
        const keys = [pin.image_key, pin.favicon_key, pin.media_key, ...pin.assets.map((a) => a.key)].filter((k): k is string => k != null);
        yield* Effect.forEach([...new Set(keys)], (key) => Effect.ignore(client.storage.delete(key)), { concurrency: 3 });
        yield* repo.deletePin(sql, sc, body.id);
        return ok;
      }),
    ),

  "tags.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.listTags(yield* PluginDatabase, yield* scope);
      }),
    ),

  // --- settings + share target ---------------------------------------------------

  "settings.get": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.getSettings(yield* PluginDatabase, yield* scope);
      }),
    ),

  "settings.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateSettingsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        if (body.defaultBoardId) {
          if (!(yield* repo.getBoard(sql, sc, body.defaultBoardId))) return yield* notFound();
        }
        if (body.defaultBoardId !== undefined) yield* repo.setDefaultBoard(sql, sc, body.defaultBoardId);
        return yield* repo.getSettings(sql, sc);
      }),
    ),

  "share.save": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ShareSaveInput, input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const url = normalizeUrl(body.url);
        // Resolve the target board: the workspace's configured default, else first, else create one.
        let boardId = (yield* repo.getSettings(sql, sc)).defaultBoardId;
        if (!boardId || !(yield* repo.getBoard(sql, sc, boardId))) {
          const list = yield* repo.listBoards(sql, sc);
          boardId =
            list[0]?.id ??
            (yield* repo.createBoard(sql, sc, { name: "Shared", description: "Links shared to Inkeep." })).id;
        }
        const pin = yield* repo.createPin(sql, sc, { boardId, url, note: body.note?.trim() || null, title: undefined });
        const fetched = yield* fetchAndApply(sql, sc.workspaceId, pin.id, url, false);
        const row = yield* withAssetOf(sql, sc, fetched ?? pin);
        return yield* withPinAssetUrl(row, repo.toPinDto(row));
      }),
    ),

  "metadata.preview": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.PreviewInput, input);
        const meta = yield* fetchMetadata(normalizeUrl(body.url));
        return {
          ok: true as const,
          finalUrl: meta.finalUrl,
          title: meta.title,
          description: meta.description,
          siteName: meta.siteName,
          imageDataUri: toDataUri(meta.image, meta.imageContentType),
          faviconDataUri: toDataUri(meta.favicon, meta.faviconContentType),
        };
      }),
    ),

  // --- bookmark folders ------------------------------------------------------------

  "folders.list": () =>
    safe(
      Effect.gen(function* () {
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        yield* sync.ensureDeletedFolder(sql, sc);
        const folders = yield* repo.listFolders(sql, sc);
        return folders.map(repo.toFolderDto);
      }),
    ),

  "folders.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateFolderInput, input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        if (body.parentId && !(yield* repo.getFolder(sql, sc, body.parentId))) return yield* notFound();
        const folder = yield* repo.createFolder(sql, sc, { name: body.name.trim(), parentId: body.parentId ?? null });
        return repo.toFolderDto(folder);
      }),
    ),

  "folders.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.UpdateFolderInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const existing = yield* repo.getFolder(sql, sc, body.id);
        if (!existing || existing.system_kind) return yield* notFound();
        let parentId = body.parentId;
        if (parentId) {
          const parent = yield* repo.getFolder(sql, sc, parentId);
          if (!parent || parent.system_kind) return yield* notFound();
          if (parentId === body.id) return yield* badRequest("invalid_input", "cycle");
          const subtree = yield* repo.descendantFolderIds(sql, sc, body.id);
          if (subtree.includes(parentId)) return yield* badRequest("invalid_input", "cycle");
        }
        const updated = yield* repo.updateFolder(sql, sc, body.id, {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(parentId !== undefined ? { parentId } : {}),
        });
        if (!updated) return yield* notFound();
        return repo.toFolderDto(updated);
      }),
    ),

  "folders.move": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.MoveFolderInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const existing = yield* repo.getFolder(sql, sc, body.id);
        if (!existing || existing.system_kind) return yield* notFound();
        const parentId = body.parentId ?? null;
        if (parentId) {
          const parent = yield* repo.getFolder(sql, sc, parentId);
          if (!parent || parent.system_kind) return yield* notFound();
          if (parentId === body.id) return yield* badRequest("invalid_input", "cycle");
          const subtree = yield* repo.descendantFolderIds(sql, sc, body.id);
          if (subtree.includes(parentId)) return yield* badRequest("invalid_input", "cycle");
        }
        const updated = yield* repo.updateFolder(sql, sc, body.id, { parentId, position: body.position });
        if (!updated) return yield* notFound();
        return repo.toFolderDto(updated);
      }),
    ),

  "folders.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.DeleteFolderInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const existing = yield* repo.getFolder(sql, sc, body.id);
        if (!existing) return yield* notFound();
        const deletedId = yield* sync.ensureDeletedFolder(sql, sc);
        if (existing.system_kind === "deleted") {
          // deleting the system folder itself is not a thing; purge semantics live in sync.purge
          return yield* badRequest("invalid_input", "cannot delete the Deleted folder");
        }
        const dead = yield* repo.descendantFolderIds(sql, sc, deletedId);
        if (dead.includes(existing.id)) {
          // already inside Deleted → purge permanently
          yield* repo.deleteFolderRow(sql, sc, body.id);
          return ok;
        }
        // soft delete: move under Deleted, remember where it came from, bump subtree revs
        yield* repo.updateFolder(sql, sc, body.id, { parentId: deletedId, prevParentId: existing.parent_id });
        yield* sync.touchSubtree(sql, sc.workspaceId, body.id);
        return ok;
      }),
    ),

  // --- bookmarks ---------------------------------------------------------------------

  "bookmarks.state": bookmarkStateHandler,

  "bookmarks.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListBookmarksInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        // A specific folder includes its subfolders (the whole subtree); "unfiled" and no-filter are unchanged.
        const rows = body.folderId && body.folderId !== "unfiled"
          ? yield* repo.listBookmarkRows(sql, sc, undefined, yield* repo.descendantFolderIds(sql, sc, body.folderId))
          : yield* repo.listBookmarkRows(sql, sc, body.folderId);
        return yield* withBookmarkAssetUrls(rows, rows.map(repo.toBookmarkDto));
      }),
    ),

  "bookmarks.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateBookmarkInput, input);
        const [sql, sc, client] = yield* Effect.all([PluginDatabase, scope, PluginClient]);
        if (body.folderId && !(yield* repo.getFolder(sql, sc, body.folderId))) return yield* notFound();
        const url = normalizeUrl(body.url);
        // Fetch metadata server-side so the list shows real titles + favicons (best-effort).
        const meta = yield* fetchMetadataOption(url);
        let faviconKey: string | null = null;
        if (meta?.favicon && meta.faviconContentType) {
          faviconKey = repo.assetKey(sc.workspaceId, "bookmark-favicon", `bmk-${ulid()}`);
          yield* client.storage.put(faviconKey, meta.favicon, meta.faviconContentType);
        }
        const bookmark = yield* repo.createBookmarkRow(sql, sc, {
          folderId: body.folderId ?? null,
          // The bookmark URL is user data, not the metadata fetcher's redirect result.
          // Keeping `url` here prevents quick-save + sync from rewriting the browser URL.
          url,
          title: body.title?.trim() || meta?.title || null,
          description: body.description?.trim() || meta?.description || null,
          faviconKey,
          faviconContentType: faviconKey ? meta!.faviconContentType : null,
        });
        return yield* withBookmarkAssetUrl(bookmark, repo.toBookmarkDto(bookmark));
      }),
    ),

  "bookmarks.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.UpdateBookmarkInput), input);
        const [sql, sc, client] = yield* Effect.all([PluginDatabase, scope, PluginClient]);
        const existing = yield* repo.getBookmark(sql, sc, body.id);
        if (!existing) return yield* notFound();
        if (body.folderId && !(yield* repo.getFolder(sql, sc, body.folderId))) return yield* notFound();
        let faviconPatch: { faviconKey?: string | null; faviconContentType?: string | null } = {};
        let urlPatch: { url?: string } = {};
        if (body.url !== undefined) {
          const url = normalizeUrl(body.url);
          if (!url) return yield* badRequest("invalid_input", "url cannot be empty");
          if (url !== existing.url) {
            const meta = yield* fetchMetadataOption(url);
            urlPatch = { url };
            if (meta?.favicon && meta.faviconContentType) {
              const key = repo.assetKey(sc.workspaceId, "bookmark-favicon", `bmk-${ulid()}`);
              yield* client.storage.put(key, meta.favicon, meta.faviconContentType);
              faviconPatch = { faviconKey: key, faviconContentType: meta.faviconContentType };
            } else {
              faviconPatch = { faviconKey: null, faviconContentType: null };
            }
          }
        }
        const updated = yield* repo.updateBookmarkRow(sql, sc, body.id, {
          ...(body.folderId !== undefined ? { folderId: body.folderId } : {}),
          ...urlPatch,
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...faviconPatch,
        });
        if (!updated) return yield* notFound();
        return yield* withBookmarkAssetUrl(updated, repo.toBookmarkDto(updated));
      }),
    ),

  "bookmarks.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.withParam(D.DeleteBookmarkInput), input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        const bm = yield* repo.getBookmark(sql, sc, body.id);
        if (!bm) return yield* notFound();
        const deletedId = yield* sync.ensureDeletedFolder(sql, sc);
        const dead = yield* repo.descendantFolderIds(sql, sc, deletedId);
        if (bm.folder_id && dead.includes(bm.folder_id)) {
          // already inside Deleted → purge permanently
          yield* sql`delete from bookmark where workspace_id = ${sc.workspaceId} and id = ${body.id}`;
          return ok;
        }
        yield* repo.updateBookmarkRow(sql, sc, body.id, { folderId: deletedId, prevFolderId: bm.folder_id });
        return ok;
      }),
    ),

  // --- browser sync ----------------------------------------------------------------------

  "sync.changes": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.SyncChangesInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        return yield* sync.listChanges(sql, sc, Math.max(0, Number(body.since ?? 0)));
      }),
    ),

  "sync.push": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.SyncPushInput, input);
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        return yield* sync.applyPush(sql, sc, [...body.ops] as unknown as D.PushOp[]);
      }),
    ),

  "sync.restore": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.SyncRestoreInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        return yield* sync.restoreItems(sql, sc, { bookmarkIds: body.bookmarkIds ? [...body.bookmarkIds] : undefined, folderIds: body.folderIds ? [...body.folderIds] : undefined });
      }),
    ),

  "sync.purge": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.SyncPurgeInput, input ?? {});
        const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
        return yield* sync.purgeDeleted(sql, sc, { bookmarkIds: body.bookmarkIds ? [...body.bookmarkIds] : undefined, folderIds: body.folderIds ? [...body.folderIds] : undefined });
      }),
    ),
};

export type InkeepHandlers = typeof handlers;

/**
 * Deletes objects (and rows) for direct uploads that were never attached to a pin within
 * UPLOAD_TTL_MS. Storage calls are invocation-scoped, so this runs inside an RPC: on every
 * `uploads.create` (cheap indexed lookup) and via `uploads.gc` for an external scheduler.
 */
/**
 * A direct upload PUT its bytes straight to object storage, so the only proof it finished is the object itself.
 * `listPage` with the exact key as prefix is the SDK's head-equivalent: it returns the key's size without
 * downloading (S3 listings carry no content type — but the type needs no check here: the presigned PUT signed
 * `content-type`, so object storage itself rejected any upload with a different one). Missing or short means
 * the pin would point at nothing.
 */
const verifyUploadedObject = function* (upload: { key: string; size: number | string }) {
  const page = yield* (yield* PluginClient).storage.listPage(upload.key, { limit: 2 });
  const object = page.objects.find((o) => o.key === upload.key);
  // All `invalid_input` (gateway → 400): a 5xx here would make the Android outbox retry a request that can
  // never succeed.
  if (!object) return yield* badRequest("invalid_input", "upload_incomplete: the file has not been uploaded yet");
  if (Number(object.size) !== Number(upload.size))
    return yield* badRequest("invalid_input", `upload_size_mismatch: expected ${upload.size} bytes, stored ${object.size}`);
};

export const gcExpiredUploads = (sql: Parameters<typeof repo.getUpload>[0]) =>
  Effect.gen(function* () {
    const expired = yield* repo.expiredUploads(sql);
    for (const row of expired) {
      // The client may or may not have PUT the object before abandoning the reservation; delete is a no-op either way.
      yield* (yield* PluginClient).storage.delete(row.key).pipe(Effect.catchAll(() => Effect.void));
      yield* repo.deleteUpload(sql, row.id);
    }
    if (expired.length > 0) console.info(`[inkeep] gc: removed ${expired.length} expired upload(s)`);
    return expired.length;
  });
