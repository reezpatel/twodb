import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

// Wire types (shared with the backend's Effect Schema — see src/server/domain.ts). The client executes
// the plugin's RPCs through the console host (`context.call`), never fetch/cookies.

export interface Board {
  id: string;
  spaceId: string | null;
  name: string;
  description: string | null;
  pinCount: number;
  createdBy: string | null;
  createdAt: string;
}

/** One uploaded asset of a pin — image (incl. GIF), video, or any other file — with its short-lived presigned GET. */
export interface PinAsset {
  id: string;
  contentType: string;
  /** `file` = rendered as a file tile, not inline. */
  kind: "image" | "video" | "file";
  size: number;
  fileName: string | null;
  url: string | null;
}

export interface Pin {
  id: string;
  boardId: string;
  url: string | null;
  finalUrl: string | null;
  title: string | null;
  description: string | null;
  note: string | null;
  siteName: string | null;
  status: "pending" | "ok" | "error";
  fetchError: string | null;
  fetchedAt: string | null;
  hasImage: boolean;
  hasFavicon: boolean;
  hasMedia: boolean;
  mediaContentType: string | null;
  /** Presigned GETs for the attachments (null when the pin has no such asset) — render these directly. */
  mediaUrl: string | null;
  imageUrl: string | null;
  faviconUrl: string | null;
  /** Every uploaded asset in display order (shown as a carousel); mediaUrl mirrors assets[0]. */
  assets: PinAsset[];
  heroKind: "image" | "video" | null;
  heroContentType: string | null;
  tags: string[];
  createdBy: string | null;
  createdAt: string;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  bookmarkCount: number;
  systemKind: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Bookmark {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  description: string | null;
  hasFavicon: boolean;
  /** Presigned GET for the favicon (null when absent). */
  faviconUrl: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** Reservation for a direct media upload (`uploads.create`): PUT the bytes to `uploadUrl`, then create the pin. */
export interface UploadReservation {
  uploadId: string;
  contentType: string;
  size: number;
  expiresAt: string;
  /** Presigned PUT (24 h). PUT the bytes here with `headers`; no API key on that request. */
  uploadUrl: string;
  headers: Record<string, string>;
}

export interface MetadataPreview {
  ok: true;
  finalUrl: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageDataUri: string | null;
  faviconDataUri: string | null;
}

/** Error thrown by the host transport: `call` rejects with an Error whose message is the error code. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// Attachments render from presigned GET URLs carried on the DTO (`mediaUrl` / `imageUrl` / `faviconUrl`): the
// browser fetches the bytes straight from object storage, so nothing streams through the plugin.
export const pinFaviconUrl = (pin: Pin) => pin.faviconUrl;
export const bookmarkFaviconUrl = (bookmark: Bookmark) => bookmark.faviconUrl;

/** Most assets a pin may hold (mirrors the plugin's MAX_PIN_ASSETS). */
export const MAX_PIN_ASSETS = 10;

/**
 * Uploads media files and creates ONE pin holding all of them: for each file reserve → PUT the bytes to
 * the presigned URL (no API key, no size cap); then `pins.create { mediaUploadIds }` in pick order.
 */
export async function createPinWithFiles(
  client: Pick<ReturnType<typeof createInkeepClient>, "createPin" | "createUpload">,
  input: { boardId: string; title?: string; note?: string; tags?: string[] },
  files: File[],
): Promise<Pin> {
  if (files.length === 0) throw new ApiError(400, "invalid_input", "Choose at least one file");
  if (files.length > MAX_PIN_ASSETS) throw new ApiError(400, "invalid_input", `A pin holds at most ${MAX_PIN_ASSETS} assets`);
  const uploadIds: string[] = [];
  for (const file of files) {
    const contentType = file.type || "application/octet-stream";
    const reservation = await client.createUpload({ contentType, size: file.size, fileName: file.name });
    const put = await fetch(reservation.uploadUrl, { method: "PUT", headers: reservation.headers, body: file });
    if (!put.ok) throw new ApiError(put.status, "upload_failed", `Upload failed for ${file.name} (${put.status})`);
    uploadIds.push(reservation.uploadId);
  }
  const title = input.title ?? (files.length === 1 ? files[0]!.name : `${files.length} files`);
  return client.createPin({ boardId: input.boardId, title, note: input.note, tags: input.tags, mediaUploadIds: uploadIds });
}

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export function createInkeepClient(context: ConsolePluginContext) {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(0, code, code);
    }
  };

  return {
    // boards
    listBoards: () => call<Board[]>("boards.list", {}),
    createBoard: (input: { name: string; description?: string }) => call<Board>("boards.create", input),
    updateBoard: (id: string, patch: { name?: string; description?: string | null; spaceId?: string | null }) =>
      call<Board>("boards.update", { id, ...patch }),
    deleteBoard: (id: string) => call<{ ok: true }>("boards.delete", { id }),

    // pins
    listPins: (boardId?: string, tag?: string) => call<Pin[]>("pins.list", { boardId, tag }),
    getPin: (id: string) => call<Pin>("pins.get", { id }),
    createPin: (input: {
      boardId: string;
      url?: string | null;
      note?: string;
      title?: string;
      /** Attach finished direct uploads (see `createUpload`), in display order. */
      mediaUploadIds?: string[];
      tags?: string[];
    }) => call<Pin>("pins.create", input),
    createUpload: (input: { contentType: string; size: number; fileName?: string }) => call<UploadReservation>("uploads.create", input),
    updatePin: (
      id: string,
      patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; url?: string; tags?: string[] },
    ) => call<Pin>("pins.update", { id, ...patch }),
    refreshPin: (id: string) => call<Pin>("pins.refresh", { id }),
    deletePin: (id: string) => call<{ ok: true }>("pins.delete", { id }),
    listTags: () => call<{ tag: string; count: number }[]>("tags.list", {}),

    // settings + share target
    getSettings: () => call<{ defaultBoardId: string | null }>("settings.get", {}),
    updateSettings: (defaultBoardId: string | null) => call<{ defaultBoardId: string | null }>("settings.update", { defaultBoardId }),
    shareSave: (input: { url: string; note?: string }) => call<Pin>("share.save", input),
    previewMetadata: (url: string) =>
      call<MetadataPreview>("metadata.preview", { url }).catch((cause) => {
        // fetch_failed surfaces as a thrown code from the host; show a readable message
        const message = cause instanceof Error && cause.message !== "fetch_failed" ? cause.message : "Could not fetch that URL";
        throw new ApiError(400, "fetch_failed", message);
      }),

    // bookmark folders
    listBookmarkFolders: () => call<BookmarkFolder[]>("folders.list", {}),
    createBookmarkFolder: (input: { name: string; parentId?: string | null }) => call<BookmarkFolder>("folders.create", input),
    updateBookmarkFolder: (id: string, patch: { name?: string; parentId?: string | null }) => call<BookmarkFolder>("folders.update", { id, ...patch }),
    moveBookmarkFolder: (id: string, parentId: string | null, position: number) =>
      call<BookmarkFolder>("folders.move", { id, parentId, position }),
    deleteBookmarkFolder: (id: string) => call<{ ok: true }>("folders.delete", { id }),

    // bookmarks
    listBookmarks: (folderId?: string) => call<Bookmark[]>("bookmarks.list", { folderId }),
    createBookmark: (input: { folderId?: string | null; url: string; title?: string; description?: string }) =>
      call<Bookmark>("bookmarks.create", input),
    updateBookmark: (id: string, patch: { folderId?: string | null; url?: string; title?: string | null; description?: string | null }) =>
      call<Bookmark>("bookmarks.update", { id, ...patch }),
    deleteBookmark: (id: string) => call<{ ok: true }>("bookmarks.delete", { id }),
    restoreDeleted: (input: { bookmarkIds?: string[]; folderIds?: string[] }) => call<{ restored: number }>("sync.restore", input),
    purgeDeleted: (input: { bookmarkIds?: string[]; folderIds?: string[] } = {}) => call<{ purged: number }>("sync.purge", input),
  };
}

export type InkeepClient = ReturnType<typeof createInkeepClient>;
