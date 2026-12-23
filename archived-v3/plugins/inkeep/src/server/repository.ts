import { Effect, type Context } from "effect";
import { ulid } from "ulid";
import { PluginDatabase, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
/** The database requirement of the background-job queries below (`PluginDatabase` as a type). */
type DbTag = Context.Tag.Identifier<typeof PluginDatabase>;
import type { PgClient } from "@effect/sql-pg/PgClient";
import type { SqlError } from "@effect/sql/SqlError";
import type { Board, Bookmark, BookmarkFolder, Pin, PinStatus } from "./domain.js";
import { frag, inList, raw } from "./domain/fragment.js";
import type { Scope } from "./scope.js";
import type { LinkMetadata } from "./lib/link-metadata.js";

export type Db = SqlClient;

// --- row types (snake_case straight from Postgres; timestamptz → Date | string) ---

export interface BoardRow {
  id: string;
  workspace_id: string;
  space_id: string | null;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: Date | string;
}

export interface PinRow {
  id: string;
  workspace_id: string;
  board_id: string;
  url: string | null;
  final_url: string | null;
  title: string | null;
  description: string | null;
  note: string | null;
  site_name: string | null;
  status: PinStatus;
  fetch_error: string | null;
  fetched_at: Date | string | null;
  image_key: string | null;
  image_content_type: string | null;
  favicon_key: string | null;
  favicon_content_type: string | null;
  hero_kind: string | null;
  hero_content_type: string | null;
  media_key: string | null;
  media_content_type: string | null;
  tags: string[] | null;
  created_by: string | null;
  created_at: Date | string;
  /** Ordered uploaded assets (images incl. GIF, videos). `media_key` mirrors assets[0] for the legacy column. */
  assets: PinAssetRow[];
}

/** What `select *`/`returning *` from `pin` yields: no asset rows yet. */
export type PinTableRow = Omit<PinRow, "assets">;

export interface PinAssetRow {
  id: string;
  pin_id: string;
  upload_id: string | null;
  key: string;
  content_type: string;
  /** pg returns bigint as text — always go through Number(). */
  size: string | number;
  position: number;
  /** Name the sender gave the file (null for assets older than this column). */
  file_name: string | null;
}

export interface BookmarkFolderRow {
  id: string;
  workspace_id: string;
  name: string;
  parent_id: string | null;
  position: number;
  system_kind: string | null;
  prev_parent_id: string | null;
  rev: number | bigint;
  updated_at: Date | string;
  created_by: string | null;
  created_at: Date | string;
}

export interface BookmarkRow {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  url: string;
  title: string | null;
  description: string | null;
  favicon_key: string | null;
  favicon_content_type: string | null;
  /** Last favicon refresh attempt (success or not); null = never attempted. */
  favicon_fetched_at: Date | string | null;
  position: number;
  prev_folder_id: string | null;
  rev: number | bigint;
  updated_at: Date | string;
  created_by: string | null;
  created_at: Date | string;
}

// --- helpers ---

export const now = () => new Date();
const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : d instanceof Date ? d.toISOString() : d);

const newId = (prefix: string) => `${prefix}_${ulid()}`;

/** Object-storage key for one binary asset (plugin storage is plugin-scoped, so workspace is in the key). */
export const assetKey = (workspaceId: string, kind: "image" | "favicon" | "media" | "bookmark-favicon", id: string) =>
  `assets/${workspaceId}/${kind}/${id}`;

/** Deterministic per-pin asset keys (the latest fetch overwrites the previous bytes). */
export const pinAssetKey = (workspaceId: string, kind: "image" | "favicon", pinId: string) =>
  assetKey(workspaceId, kind, `pin-${pinId}`);

/** Normalizes tags: trim, drop empties, dedupe case-insensitively, cap length/count. */
function cleanTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().toLowerCase().slice(0, 40);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 50) break;
  }
  return out;
}

const tagsJson = (tags: string[] | undefined) => JSON.stringify(cleanTags(tags));

/** How a client renders an asset: images (incl. GIF) inline, video inline, anything else as a file tile. */
export type AssetKind = "image" | "video" | "file";
export const assetKind = (contentType: string): AssetKind => {
  const type = contentType.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  return "file";
};

const pinDto = (r: PinRow): Pin => ({
  id: r.id,
  boardId: r.board_id,
  url: r.url,
  finalUrl: r.final_url,
  title: r.title,
  description: r.description,
  note: r.note,
  siteName: r.site_name,
  status: r.status,
  fetchError: r.fetch_error,
  fetchedAt: iso(r.fetched_at),
  hasImage: r.image_key != null,
  hasFavicon: r.favicon_key != null,
  hasMedia: r.assets.length > 0,
  mediaContentType: r.assets[0]?.content_type ?? null,
  // Presigned GET URLs are filled in by `withAssetUrls` at the handler boundary (needs the invocation).
  mediaUrl: null,
  imageUrl: null,
  faviconUrl: null,
  assets: r.assets.map((a) => ({ id: a.id, contentType: a.content_type, kind: assetKind(a.content_type), size: Number(a.size), fileName: a.file_name, url: null })),
  heroKind: (r.hero_kind as "image" | "video" | null) ?? null,
  heroContentType: r.hero_content_type,
  tags: Array.isArray(r.tags) ? r.tags : [],
  createdBy: r.created_by,
  createdAt: iso(r.created_at)!,
});

const boardDto = (r: BoardRow & { pin_count?: number | string }): Board => ({
  id: r.id,
  spaceId: r.space_id,
  name: r.name,
  description: r.description,
  pinCount: Number(r.pin_count ?? 0),
  createdBy: r.created_by,
  createdAt: iso(r.created_at)!,
});

const folderDto = (r: BookmarkFolderRow & { bookmark_count?: number | string }): BookmarkFolder => ({
  id: r.id,
  name: r.name,
  parentId: r.parent_id,
  position: Number(r.position),
  bookmarkCount: Number(r.bookmark_count ?? 0),
  systemKind: r.system_kind,
  createdBy: r.created_by,
  createdAt: iso(r.created_at)!,
});

const bookmarkDto = (r: BookmarkRow): Bookmark => ({
  id: r.id,
  folderId: r.folder_id,
  url: r.url,
  title: r.title,
  description: r.description,
  hasFavicon: r.favicon_key != null,
  faviconUrl: null, // filled by `withAssetUrls`
  createdBy: r.created_by,
  createdAt: iso(r.created_at)!,
});

// --- boards ------------------------------------------------------------------

export const listBoards = (sql: Db, scope: Scope): Effect.Effect<Board[], SqlError> =>
  Effect.map(
    sql<{ id: string; space_id: string | null; name: string; description: string | null; created_by: string | null; created_at: Date; pin_count: number }>`
      select b.*, (select count(*)::int from pin p where p.board_id = b.id) as pin_count
      from board b
      where b.workspace_id = ${scope.workspaceId}
      order by b.created_at asc`,
    (rows) => rows.map((r) => boardDto({ ...r, workspace_id: scope.workspaceId })),
  );

export const getBoard = (sql: Db, scope: Scope, id: string): Effect.Effect<BoardRow | null, SqlError> =>
  Effect.map(
    sql<BoardRow>`select * from board where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

export const createBoard = (
  sql: Db,
  scope: Scope,
  input: { name: string; description?: string | null; spaceId?: string | null },
): Effect.Effect<Board, SqlError> =>
  Effect.map(
    sql<BoardRow>`
      insert into board (id, workspace_id, space_id, name, description, created_by)
      values (${newId("brd")}, ${scope.workspaceId}, ${input.spaceId ?? null}, ${input.name}, ${input.description ?? null}, ${scope.actor})
      returning *`,
    (rows) => boardDto(rows[0]!),
  );

export const updateBoard = (
  sql: Db,
  scope: Scope,
  id: string,
  patch: { name?: string; description?: string | null; spaceId?: string | null },
): Effect.Effect<BoardRow | null, SqlError> =>
  Effect.map(
    sql<BoardRow>`
      update board set
        name = coalesce(${patch.name ?? null}, name),
        description = case when ${patch.description !== undefined} then ${patch.description ?? null} else description end,
        space_id = case when ${patch.spaceId !== undefined} then ${patch.spaceId ?? null} else space_id end
      where workspace_id = ${scope.workspaceId} and id = ${id}
      returning *`,
    (rows) => rows[0] ?? null,
  );

export const deleteBoard = (sql: Db, scope: Scope, id: string): Effect.Effect<boolean, SqlError> =>
  Effect.map(
    sql`delete from board where workspace_id = ${scope.workspaceId} and id = ${id}`,
    () => true,
  );

// --- pins --------------------------------------------------------------------

export const listPinRows = (sql: Db, scope: Scope, boardId?: string, tag?: string): Effect.Effect<readonly PinTableRow[], SqlError> =>
  sql<PinTableRow>`
    select * from pin
    where workspace_id = ${scope.workspaceId}
    ${boardId ? frag`and board_id = ${boardId}` : raw("")}
    ${tag ? frag`and tags @> ${JSON.stringify([tag])}::jsonb` : raw("")}
    order by created_at desc`;

export const getPin = (sql: Db, scope: Scope, id: string): Effect.Effect<PinTableRow | null, SqlError> =>
  Effect.map(
    sql<PinTableRow>`select * from pin where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

/** One asset to attach at creation: a verified upload (key/type/size come from the upload row). */
export interface NewPinAsset {
  uploadId: string;
  key: string;
  contentType: string;
  size: number;
  fileName?: string | null;
}

export interface CreatePinInputRow {
  boardId: string;
  url?: string | null;
  note?: string | null;
  /** Assets in display order. `pin.media_key` is set from the first one (legacy single-asset column). */
  assets?: NewPinAsset[];
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
  tags?: string[];
}

export const createPin = (sql: PgClient, scope: Scope, input: CreatePinInputRow): Effect.Effect<PinTableRow, SqlError, PgClient> =>
  Effect.gen(function* () {
    const assets = input.assets ?? [];
    // Pin + asset rows go in together so a pin never exists without (or with half of) its assets.
    // `withTransaction` provides the transactional client through the same PgClient tag every handler
    // already provides (`PluginDatabase`), so the callback requires nothing new at runtime.
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const tx: Db = yield* PluginDatabase;
        const pin = (
          yield* tx<PinTableRow>`
            insert into pin (id, workspace_id, board_id, url, note, status, title, description, site_name, media_key, media_content_type, tags, created_by)
            values (${newId("pin")}, ${scope.workspaceId}, ${input.boardId}, ${input.url ?? null}, ${input.note ?? null},
                    'pending', ${input.title ?? null}, ${input.description ?? null}, ${input.siteName ?? null},
                    ${assets[0]?.key ?? null}, ${assets[0]?.contentType ?? null}, ${tagsJson(input.tags)}::jsonb, ${scope.actor})
            returning *`
        )[0]!;
        yield* insertPinAssets(tx, scope, pin.id, assets);
        return pin;
      }),
    );
  });

/** Writes the ordered asset rows for a freshly created pin (ids are deterministic per pin+position). */
const insertPinAssets = (tx: Db, scope: Scope, pinId: string, assets: NewPinAsset[]) =>
  Effect.forEach(assets, (asset, position) =>
    tx`insert into pin_asset (id, workspace_id, pin_id, upload_id, key, content_type, size, position, file_name)
        values (${"pa_" + newId("a")}, ${scope.workspaceId}, ${pinId}, ${asset.uploadId}, ${asset.key}, ${asset.contentType}, ${asset.size}, ${position}, ${asset.fileName ?? null})`,
  );

/** All asset rows for the given pins, ordered by position — one query, grouped by pin id. */
export const pinAssetsByPin = (sql: Db, scope: Scope, pinIds: string[]): Effect.Effect<Map<string, PinAssetRow[]>, SqlError> =>
  Effect.map(
    sql<PinAssetRow & { size: string }>`
      select id, pin_id, upload_id, key, content_type, size, position, file_name from pin_asset
      where workspace_id = ${scope.workspaceId} and pin_id in ${inList(pinIds)}
      order by pin_id, position`,
    (rows) => {
      const byPin = new Map<string, PinAssetRow[]>();
      for (const row of rows) {
        const list = byPin.get(row.pin_id) ?? [];
        list.push({ ...row, size: Number(row.size) });
        byPin.set(row.pin_id, list);
      }
      return byPin;
    },
  );

/** Decorates bare pin rows with their ordered asset rows (one query for the whole page). */
export const withAssets = (sql: Db, scope: Scope, rows: readonly PinTableRow[]): Effect.Effect<PinRow[], SqlError> =>
  Effect.map(
    rows.length ? pinAssetsByPin(sql, scope, rows.map((r) => r.id)) : Effect.succeed(new Map<string, PinAssetRow[]>()),
    (byPin) => rows.map((row) => ({ ...row, assets: byPin.get(row.id) ?? [] })),
  );

export const withAsset = (sql: Db, scope: Scope, row: PinTableRow | null): Effect.Effect<PinRow | null, SqlError> =>
  Effect.map(withAssets(sql, scope, row ? [row] : []), (rows) => rows[0] ?? null);

/** `withAsset` for a row known to exist (the caller already handled the null case). */
export const withAssetOf = (sql: Db, scope: Scope, row: PinTableRow): Effect.Effect<PinRow, SqlError> =>
  Effect.map(withAssets(sql, scope, [row]), (rows) => rows[0]!);

/** Attaches assets to an existing pin, appending after the current last position. */
export const appendPinAssets = (sql: Db, scope: Scope, pinId: string, assets: NewPinAsset[]): Effect.Effect<void, SqlError> =>
  Effect.gen(function* () {
    const last = yield* sql<{ position: number }>`select coalesce(max(position), -1) as position from pin_asset where pin_id = ${pinId}`;
    const base = Number(last[0]?.position ?? -1) + 1;
    yield* Effect.forEach(assets, (asset, i) =>
      sql`insert into pin_asset (id, workspace_id, pin_id, upload_id, key, content_type, size, position, file_name)
          values (${"pa_" + newId("a")}, ${scope.workspaceId}, ${pinId}, ${asset.uploadId}, ${asset.key}, ${asset.contentType}, ${asset.size}, ${base + i}, ${asset.fileName ?? null})`,
    );
  });

// ---- direct uploads -------------------------------------------------------------------------------------

export interface UploadRow {
  id: string;
  workspace_id: string;
  key: string;
  content_type: string;
  size: string | number;
  /** `pending` = reserved but not yet owned by a pin; `attached` = a pin owns it (immune to GC). */
  status: "pending" | "attached";
  pin_id: string | null;
  created_at: Date;
  expires_at: Date;
  file_name: string | null;
}

export const createUpload = (sql: Db, scope: Scope, input: { id: string; key: string; contentType: string; size: number; expiresAt: Date; fileName: string | null }) =>
  sql`insert into upload (id, workspace_id, key, content_type, size, expires_at, file_name) values (${input.id}, ${scope.workspaceId}, ${input.key}, ${input.contentType}, ${input.size}, ${input.expiresAt}, ${input.fileName})`;

export const getUpload = (sql: Db, scope: Scope, id: string) =>
  Effect.map(
    sql<UploadRow>`select * from upload where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

export const attachUpload = (sql: Db, id: string, pinId: string) =>
  sql`update upload set status = 'attached', pin_id = ${pinId}, expires_at = null where id = ${id}`;

export const deleteUpload = (sql: Db, id: string) => sql`delete from upload where id = ${id}`;

/** Reservations past their TTL that never became part of a pin — the GC deletes the object (if any) and the row. */
export const expiredUploads = (sql: Db) =>
  sql<UploadRow>`select * from upload where status = 'pending' and expires_at is not null and expires_at < now()`;

export const updatePinRow = (
  sql: Db,
  scope: Scope,
  id: string,
  patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; url?: string; tags?: string[] },
): Effect.Effect<PinTableRow | null, SqlError> =>
  Effect.map(
    sql<PinTableRow>`
      update pin set
        board_id = coalesce(${patch.boardId ?? null}, board_id),
        title = case when ${patch.title !== undefined} then ${patch.title ?? null} else title end,
        description = case when ${patch.description !== undefined} then ${patch.description ?? null} else description end,
        note = case when ${patch.note !== undefined} then ${patch.note ?? null} else note end,
        url = coalesce(${patch.url ?? null}, url),
        tags = coalesce(${patch.tags === undefined ? null : tagsJson(patch.tags)}::jsonb, tags)
      where workspace_id = ${scope.workspaceId} and id = ${id}
      returning *`,
    (rows) => rows[0] ?? null,
  );

/** Applies the result of a metadata fetch. Title/description only fill in when the pin doesn't already
 * have (user-edited) values unless `overwriteText` is set (explicit refresh). */
export const applyFetch = (
  sql: Db,
  workspaceId: string,
  id: string,
  result: ({ ok: true; overwriteText: boolean } & LinkMetadata) | { ok: false; error: string },
): Effect.Effect<PinTableRow | null, SqlError> =>
  Effect.gen(function* () {
    if (!result.ok) {
      return yield* sql<PinTableRow>`
        update pin set status = 'error', fetch_error = ${result.error}, fetched_at = ${now()}
        where id = ${id}
        returning *`.pipe(Effect.map((rows) => rows[0] ?? null));
    }
    const imageKey = result.image ? pinAssetKey(workspaceId, "image", id) : null;
    return yield* sql<PinTableRow>`
      update pin set
        status = 'ok',
        fetch_error = null,
        fetched_at = ${now()},
        final_url = ${result.finalUrl},
        title = case when ${result.overwriteText} or title is null then ${result.title} else title end,
        description = case when ${result.overwriteText} or description is null then ${result.description} else description end,
        site_name = ${result.siteName},
        image_key = ${imageKey},
        image_content_type = ${result.image ? result.imageContentType : null},
        hero_kind = ${result.image ? "image" : null},
        hero_content_type = ${result.image ? result.imageContentType : null},
        favicon_key = ${result.favicon ? pinAssetKey(workspaceId, "favicon", id) : null},
        favicon_content_type = ${result.favicon ? result.faviconContentType : null}
      where id = ${id}
      returning *`.pipe(Effect.map((rows) => rows[0] ?? null));
  });

/** Marks a media-only pin as immediately ok. */
export const markPinFetched = (sql: Db, id: string): Effect.Effect<void, SqlError> =>
  Effect.as(sql`update pin set status = 'ok', fetched_at = ${now()} where id = ${id}`, undefined);

export const setPinMedia = (
  sql: Db,
  scope: Scope,
  id: string,
  mediaKey: string | null,
  contentType: string | null,
): Effect.Effect<PinTableRow | null, SqlError> =>
  Effect.map(
    sql<PinTableRow>`
      update pin set media_key = ${mediaKey}, media_content_type = ${contentType}
      where workspace_id = ${scope.workspaceId} and id = ${id}
      returning *`,
    (rows) => rows[0] ?? null,
  );

export const deletePin = (sql: Db, scope: Scope, id: string): Effect.Effect<boolean, SqlError> =>
  Effect.as(sql`delete from pin where workspace_id = ${scope.workspaceId} and id = ${id}`, true);

/** Distinct tags across the workspace's pins, with counts (for filter chips / suggestions). */
export const listTags = (sql: Db, scope: Scope): Effect.Effect<{ tag: string; count: number }[], SqlError> =>
  Effect.map(
    sql<{ tag: string; count: number }>`
      select t.tag as tag, count(*)::int as count
      from pin, jsonb_array_elements_text(tags) as t(tag)
      where pin.workspace_id = ${scope.workspaceId}
      group by t.tag order by count desc, t.tag asc`,
    (rows) => rows.map((r) => ({ tag: r.tag, count: Number(r.count) })),
  );

// --- bookmark folders ----------------------------------------------------------

export const listFolders = (sql: Db, scope: Scope): Effect.Effect<(BookmarkFolderRow & { bookmark_count: number })[], SqlError> =>
  Effect.map(
    sql<BookmarkFolderRow & { bookmark_count: number }>`
      select f.*, (select count(*)::int from bookmark b where b.folder_id = f.id) as bookmark_count
      from bookmark_folder f
      where f.workspace_id = ${scope.workspaceId}
      order by f.position asc, f.created_at asc`,
    (rows) => rows.map((r) => ({ ...r, bookmark_count: Number(r.bookmark_count) })),
  );

export const getFolder = (sql: Db, scope: Scope, id: string): Effect.Effect<BookmarkFolderRow | null, SqlError> =>
  Effect.map(
    sql<BookmarkFolderRow>`select * from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

/** Ids of a folder plus all its descendant folders. */
export const descendantFolderIds = (sql: Db, scope: Scope, id: string): Effect.Effect<string[], SqlError> =>
  Effect.map(
    sql<{ id: string }>`
      with recursive tree as (
        select id, parent_id from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${id}
        union all
        select f.id, f.parent_id from bookmark_folder f join tree t on f.parent_id = t.id where f.workspace_id = ${scope.workspaceId}
      )
      select id from tree`,
    (rows) => rows.map((r) => r.id),
  );

/** Next position among a parent's children (for appending a new folder). */
const nextPosition = (sql: Db, scope: Scope, parentId: string | null): Effect.Effect<number, SqlError> =>
  Effect.map(
    sql<{ max: number | null }>`
      select max(position) as max from bookmark_folder
      where workspace_id = ${scope.workspaceId} and parent_id is not distinct from ${parentId}`,
    (rows) => (Number(rows[0]?.max) || 0) + 1,
  );

export const createFolder = (
  sql: Db,
  scope: Scope,
  input: { name: string; parentId?: string | null },
): Effect.Effect<BookmarkFolderRow, SqlError> =>
  Effect.flatMap(nextPosition(sql, scope, input.parentId ?? null), (position) =>
    Effect.map(
      sql<BookmarkFolderRow>`
        insert into bookmark_folder (id, workspace_id, name, parent_id, position, created_by)
        values (${newId("fld")}, ${scope.workspaceId}, ${input.name}, ${input.parentId ?? null}, ${position}, ${scope.actor})
        returning *`,
      (rows) => rows[0]!,
    ),
  );

export const updateFolder = (
  sql: Db,
  scope: Scope,
  id: string,
  patch: { name?: string; parentId?: string | null; position?: number; prevParentId?: string | null },
): Effect.Effect<BookmarkFolderRow | null, SqlError> =>
  Effect.map(
    sql<BookmarkFolderRow>`
      update bookmark_folder set
        name = coalesce(${patch.name ?? null}, name),
        parent_id = case when ${patch.parentId !== undefined} then ${patch.parentId ?? null} else parent_id end,
        position = coalesce(${patch.position ?? null}, position),
        prev_parent_id = case when ${patch.prevParentId !== undefined} then ${patch.prevParentId ?? null} else prev_parent_id end
      where workspace_id = ${scope.workspaceId} and id = ${id}
      returning *`,
    (rows) => rows[0] ?? null,
  );

export const deleteFolderRow = (sql: Db, scope: Scope, id: string): Effect.Effect<boolean, SqlError> =>
  Effect.as(sql`delete from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${id}`, true);

// --- bookmarks -----------------------------------------------------------------

export const listBookmarkRows = (sql: Db, scope: Scope, folderId?: string, folderIds?: string[]): Effect.Effect<readonly BookmarkRow[], SqlError> =>
  sql<BookmarkRow>`
    select * from bookmark
    where workspace_id = ${scope.workspaceId}
    ${folderIds ? frag`and folder_id in ${inList(folderIds)}` : folderId === "unfiled" ? raw("and folder_id is null") : folderId ? frag`and folder_id = ${folderId}` : raw("")}
    order by created_at desc`;

export const listBookmarks = (sql: Db, scope: Scope, folderId?: string, folderIds?: string[]): Effect.Effect<Bookmark[], SqlError> =>
  Effect.map(listBookmarkRows(sql, scope, folderId, folderIds), (rows) => rows.map(bookmarkDto));

export const getBookmark = (sql: Db, scope: Scope, id: string): Effect.Effect<BookmarkRow | null, SqlError> =>
  Effect.map(
    sql<BookmarkRow>`select * from bookmark where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

export const createBookmarkRow = (
  sql: Db,
  scope: Scope,
  input: {
    folderId: string | null;
    url: string;
    title?: string | null;
    description?: string | null;
    faviconKey?: string | null;
    faviconContentType?: string | null;
  },
): Effect.Effect<BookmarkRow, SqlError> =>
  Effect.map(
    sql<BookmarkRow>`
      insert into bookmark (id, workspace_id, folder_id, url, title, description, favicon_key, favicon_content_type, created_by)
      values (${newId("bmk")}, ${scope.workspaceId}, ${input.folderId}, ${input.url}, ${input.title ?? null},
              ${input.description ?? null}, ${input.faviconKey ?? null}, ${input.faviconContentType ?? null}, ${scope.actor})
      returning *`,
    (rows) => rows[0]!,
  );

export const updateBookmarkRow = (
  sql: Db,
  scope: Scope,
  id: string,
  patch: {
    folderId?: string | null;
    prevFolderId?: string | null;
    url?: string;
    title?: string | null;
    description?: string | null;
    faviconKey?: string | null;
    faviconContentType?: string | null;
  },
): Effect.Effect<BookmarkRow | null, SqlError> =>
  Effect.map(
    sql<BookmarkRow>`
      update bookmark set
        folder_id = case when ${patch.folderId !== undefined} then ${patch.folderId ?? null} else folder_id end,
        prev_folder_id = case when ${patch.prevFolderId !== undefined} then ${patch.prevFolderId ?? null} else prev_folder_id end,
        url = coalesce(${patch.url ?? null}, url),
        title = case when ${patch.title !== undefined} then ${patch.title ?? null} else title end,
        description = case when ${patch.description !== undefined} then ${patch.description ?? null} else description end,
        favicon_key = case when ${patch.faviconKey !== undefined} then ${patch.faviconKey ?? null} else favicon_key end,
        favicon_content_type = case when ${patch.faviconContentType !== undefined} then ${patch.faviconContentType ?? null} else favicon_content_type end
      where workspace_id = ${scope.workspaceId} and id = ${id}
      returning *`,
    (rows) => rows[0] ?? null,
  );

// --- bookmark favicon refresh (background) ----------------------------------------

// These three read `PluginDatabase` themselves (no `sql` argument): they run from the background
// refresh job, which has no request scope, so the caller only provides the database layer.
/** Every workspace that has at least one bookmark — the refresh job runs once per workspace. */
export const bookmarkWorkspaceIds = (): Effect.Effect<string[], SqlError, DbTag> =>
  Effect.flatMap(PluginDatabase, (sql) =>
    Effect.map(sql<{ workspace_id: string }>`select distinct workspace_id from bookmark`, (rows) => rows.map((r) => r.workspace_id)));

/**
 * Bookmarks whose favicon is due: never attempted, or last attempted before `olderThan`. Never-fetched
 * first, then oldest attempt first. Bookmarks inside the Deleted subtree are skipped (they are on their
 * way out). `limit` bounds the fan-out per run.
 */
export const bookmarksDueForFavicon = (workspaceId: string, olderThan: Date, limit: number): Effect.Effect<readonly BookmarkRow[], SqlError, DbTag> =>
  Effect.flatMap(PluginDatabase, (sql) =>
    sql<BookmarkRow>`
    select b.* from bookmark b
    left join bookmark_folder f on f.id = b.folder_id
    where b.workspace_id = ${workspaceId}
      and coalesce(f.system_kind, '') <> 'deleted'
      and (b.favicon_fetched_at is null or b.favicon_fetched_at < ${olderThan})
    order by (b.favicon_fetched_at is null) desc, b.favicon_fetched_at asc
    limit ${limit}`);

/**
 * Records a favicon refresh attempt. `faviconKey` null = the site has no usable icon right now (the
 * existing key, if any, is kept unless `clear` is set). Only favicon columns are touched, so the sync
 * trigger leaves `rev`/`updated_at` alone — browsers are not told about cosmetic refreshes.
 */
export const setBookmarkFavicon = (
  workspaceId: string,
  id: string,
  patch: { faviconKey: string | null; faviconContentType: string | null; clear?: boolean },
): Effect.Effect<void, SqlError, DbTag> =>
  Effect.flatMap(PluginDatabase, (sql) =>
    sql`
    update bookmark set
      favicon_key = case
        when ${patch.faviconKey != null} then ${patch.faviconKey}
        when ${patch.clear ? true : false} then null
        else favicon_key end,
      favicon_content_type = case
        when ${patch.faviconKey != null} then ${patch.faviconContentType}
        when ${patch.clear ? true : false} then null
        else favicon_content_type end,
      favicon_fetched_at = now()
    where workspace_id = ${workspaceId} and id = ${id}`);

/** The object key of a bookmark's current favicon, so the refresh can delete the superseded object. */
export const bookmarkFaviconKey = (sql: Db, workspaceId: string, id: string): Effect.Effect<string | null, SqlError> =>
  Effect.map(
    sql<{ favicon_key: string | null }>`select favicon_key from bookmark where workspace_id = ${workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0]?.favicon_key ?? null,
  );

// --- settings ------------------------------------------------------------------

export const getSettings = (sql: Db, scope: Scope): Effect.Effect<{ defaultBoardId: string | null }, SqlError> =>
  Effect.map(
    sql<{ default_board_id: string | null }>`select default_board_id from workspace_settings where workspace_id = ${scope.workspaceId} limit 1`,
    (rows) => ({ defaultBoardId: rows[0]?.default_board_id ?? null }),
  );

export const setDefaultBoard = (sql: Db, scope: Scope, boardId: string | null): Effect.Effect<void, SqlError> =>
  Effect.as(
    sql`
      insert into workspace_settings (workspace_id, default_board_id)
      values (${scope.workspaceId}, ${boardId})
      on conflict (workspace_id) do update set default_board_id = ${boardId}`,
    undefined,
  );

// --- DTO re-exports -------------------------------------------------------------

export const toPinDto = pinDto;
export const toBoardDto = boardDto;
export const toFolderDto = folderDto;
export const toBookmarkDto = bookmarkDto;

