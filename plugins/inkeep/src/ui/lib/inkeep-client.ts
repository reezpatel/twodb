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
  createdBy: string | null;
  createdAt: string;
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

// The binary-asset HTTP routes are declared in plugin.json and served by the console gateway at
// `/apps/<plugin-id>/<path>` with a workspace API key. The plugin UI runs in the console origin,
// where those routes are authenticated by the session cookie — the same-origin path works.
const ASSETS_BASE = "/apps/inkeep";

export const pinImageUrl = (pin: Pin) => `${ASSETS_BASE}/pins/${pin.id}/image`;
export const pinFaviconUrl = (pin: Pin) => `${ASSETS_BASE}/pins/${pin.id}/favicon`;
export const pinMediaUrl = (pin: Pin) => `${ASSETS_BASE}/pins/${pin.id}/media`;
export const bookmarkFaviconUrl = (bookmark: Bookmark) => `${ASSETS_BASE}/bookmarks/${bookmark.id}/favicon`;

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
      tags?: string[];
    }) => call<Pin>("pins.create", input),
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
