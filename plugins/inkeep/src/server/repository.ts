import { Effect } from "effect";
import { ulid } from "ulid";
import { PluginDatabase, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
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
  hasMedia: r.media_key != null,
  mediaContentType: r.media_content_type,
  // Presigned GET URLs are filled in by `withAssetUrls` at the handler boundary (needs the invocation).
  mediaUrl: null,
  imageUrl: null,
  faviconUrl: null,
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

export const listPinRows = (sql: Db, scope: Scope, boardId?: string, tag?: string): Effect.Effect<readonly PinRow[], SqlError> =>
  sql<PinRow>`
    select * from pin
    where workspace_id = ${scope.workspaceId}
    ${boardId ? frag`and board_id = ${boardId}` : raw("")}
    ${tag ? frag`and tags @> ${JSON.stringify([tag])}::jsonb` : raw("")}
    order by created_at desc`;

export const listPins = (sql: Db, scope: Scope, boardId?: string, tag?: string): Effect.Effect<Pin[], SqlError> =>
  Effect.map(listPinRows(sql, scope, boardId, tag), (rows) => rows.map(pinDto));

export const getPin = (sql: Db, scope: Scope, id: string): Effect.Effect<PinRow | null, SqlError> =>
  Effect.map(
    sql<PinRow>`select * from pin where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

export interface CreatePinInputRow {
  boardId: string;
  url?: string | null;
  note?: string | null;
  mediaKey?: string | null;
  mediaContentType?: string | null;
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
  tags?: string[];
}

export const createPin = (sql: Db, scope: Scope, input: CreatePinInputRow): Effect.Effect<PinRow, SqlError> =>
  Effect.map(
    sql<PinRow>`
      insert into pin (id, workspace_id, board_id, url, note, status, title, description, site_name, media_key, media_content_type, tags, created_by)
      values (${newId("pin")}, ${scope.workspaceId}, ${input.boardId}, ${input.url ?? null}, ${input.note ?? null},
              'pending', ${input.title ?? null}, ${input.description ?? null}, ${input.siteName ?? null},
              ${input.mediaKey ?? null}, ${input.mediaContentType ?? null}, ${tagsJson(input.tags)}::jsonb, ${scope.actor})
      returning *`,
    (rows) => rows[0]!,
  );

// ---- direct uploads -------------------------------------------------------------------------------------

export interface UploadRow {
  id: string;
  workspace_id: string;
  key: string;
  content_type: string;
  size: string | number;
  status: "pending" | "complete" | "attached";
  pin_id: string | null;
  created_at: Date;
  expires_at: Date;
}

export const createUpload = (sql: Db, scope: Scope, input: { id: string; key: string; contentType: string; size: number; expiresAt: Date }) =>
  sql`insert into upload (id, workspace_id, key, content_type, size, expires_at) values (${input.id}, ${scope.workspaceId}, ${input.key}, ${input.contentType}, ${input.size}, ${input.expiresAt})`;

export const getUpload = (sql: Db, scope: Scope, id: string) =>
  Effect.map(
    sql<UploadRow>`select * from upload where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`,
    (rows) => rows[0] ?? null,
  );

export const attachUpload = (sql: Db, id: string, pinId: string) =>
  sql`update upload set status = 'attached', pin_id = ${pinId}, expires_at = null where id = ${id}`;

export const deleteUpload = (sql: Db, id: string) => sql`delete from upload where id = ${id}`;

/** The raw body landed in storage; the pin may now reference it. */
export const completeUpload = (sql: Db, id: string) => sql`update upload set status = 'complete' where id = ${id}`;

/** Uploads past their TTL that never became part of a pin — the GC deletes the object and the row. */
export const expiredUploads = (sql: Db) =>
  sql<UploadRow>`select * from upload where status in ('pending', 'complete') and expires_at is not null and expires_at < now()`;

export const updatePinRow = (
  sql: Db,
  scope: Scope,
  id: string,
  patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; url?: string; tags?: string[] },
): Effect.Effect<PinRow | null, SqlError> =>
  Effect.map(
    sql<PinRow>`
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
): Effect.Effect<PinRow | null, SqlError> =>
  Effect.gen(function* () {
    if (!result.ok) {
      return yield* sql<PinRow>`
        update pin set status = 'error', fetch_error = ${result.error}, fetched_at = ${now()}
        where id = ${id}
        returning *`.pipe(Effect.map((rows) => rows[0] ?? null));
    }
    const imageKey = result.image ? pinAssetKey(workspaceId, "image", id) : null;
    return yield* sql<PinRow>`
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
): Effect.Effect<PinRow | null, SqlError> =>
  Effect.map(
    sql<PinRow>`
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

