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
  /** Presigned GETs for the attachments (null when absent / no public storage endpoint) — render these directly. */
  mediaUrl?: string | null;
  imageUrl?: string | null;
  faviconUrl?: string | null;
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
  faviconUrl?: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** Reservation for a direct media upload (`uploads.create`): PUT the bytes to `uploadUrl`, then create the pin. */
export interface UploadReservation {
  uploadId: string;
  contentType: string;
  size: number;
  expiresAt: string;
  /** Presigned PUT (~1 h). Null on hosts without a public storage endpoint — fall back to base64. */
  uploadUrl: string | null;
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

// Attachments render from presigned GET URLs carried on the DTO (`mediaUrl` / `imageUrl` / `faviconUrl`) so the
// browser fetches the bytes straight from object storage. The same-origin byte-stream routes below are the
// fallback for older servers / hosts without a public storage endpoint: they are declared in plugin.json, served
// by the console gateway at `/apps/<plugin-id>/<path>`, and authenticated by the session cookie.
const ASSETS_BASE = "/apps/inkeep";

export const pinImageUrl = (pin: Pin) => pin.imageUrl ?? `${ASSETS_BASE}/pins/${pin.id}/image`;
export const pinFaviconUrl = (pin: Pin) => pin.faviconUrl ?? `${ASSETS_BASE}/pins/${pin.id}/favicon`;
export const pinMediaUrl = (pin: Pin) => pin.mediaUrl ?? `${ASSETS_BASE}/pins/${pin.id}/media`;
export const bookmarkFaviconUrl = (bookmark: Bookmark) => bookmark.faviconUrl ?? `${ASSETS_BASE}/bookmarks/${bookmark.id}/favicon`;

/**
 * Uploads a media file and creates the pin. Direct path: reserve → PUT the bytes to the presigned URL (no
 * base64, no size cap) → pin by `mediaUploadId`. Falls back to inline base64 when the host cannot presign.
 */
export async function createPinWithFile(
  client: Pick<ReturnType<typeof createInkeepClient>, "createPin" | "createUpload">,
  input: { boardId: string; title?: string; note?: string; tags?: string[] },
  file: File,
): Promise<Pin> {
  const contentType = file.type || "application/octet-stream";
  const reservation = await client.createUpload({ contentType, size: file.size, fileName: file.name });
  if (reservation.uploadUrl) {
    const put = await fetch(reservation.uploadUrl, { method: "PUT", headers: reservation.headers, body: file });
    if (!put.ok) throw new ApiError(put.status, "upload_failed", `Upload failed (${put.status})`);
    return client.createPin({ boardId: input.boardId, title: input.title ?? file.name, note: input.note, tags: input.tags, mediaUploadId: reservation.uploadId });
  }
  return client.createPin({ boardId: input.boardId, title: input.title ?? file.name, note: input.note, tags: input.tags, mediaBase64: await fileToBase64(file), mediaContentType: contentType });
}

/** Reads a File into base64 (data: prefix stripped) for media uploads. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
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
      mediaBase64?: string;
      mediaContentType?: string;
      /** Attach a finished direct upload (see `createUpload`) instead of inline base64. */
      mediaUploadId?: string;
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
