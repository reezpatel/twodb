// Gateway client. Every request carries `Authorization: Bearer <apiKey>` against
// `<base>/apps/inkeep/<path>` (the plugin's `http.routes`). A 401/403 means the key is gone: the
// session is cleared and the app returns to sign-in. Attachments never pass through here: the DTOs
// carry presigned URLs that <img>/<video> load straight from object storage.
import { fetch } from "@tauri-apps/plugin-http";
import { ulid } from "ulid";
import { readNativeJson } from "./native-http";
import type { Board, Bookmark, BookmarkFolder, MetadataPreview, Pin, PushOp, PushResult, Session, Settings, SyncChanges, BookmarkState } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Transport {
  session: Session;
  onUnauthorized: () => void;
}

let transport: Transport | null = null;
export function setTransport(next: Transport | null) {
  // Same session → keep the identity so consumers that captured `transport` stay valid; the
  // `onUnauthorized` closure is re-created per render but is behaviourally identical.
  if (transport?.session === next?.session) return;
  transport = next;
}

export async function rawFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  if (!transport) throw new ApiError(0, "not_signed_in", "Sign in to Inkeep first");
  const { session, onUnauthorized } = transport;
  const base = session.base.replace(/\/+$/, "");
  const method = init.method ?? "GET";
  const res = await fetch(`${base}/apps/inkeep/${path.replace(/^\/+/, "")}`, {
    method,
    headers: { authorization: `Bearer ${session.apiKey}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    connectTimeout: 15_000,
  });
  if (res.status === 401 || res.status === 403) onUnauthorized();
  return res;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!transport) throw new ApiError(0, "not_signed_in", "Sign in to Inkeep first");
  const { session, onUnauthorized } = transport;
  const base = session.base.replace(/\/+$/, "");
  const response = await readNativeJson(`${base}/apps/inkeep/${path.replace(/^\/+/, "")}`, {
    method,
    headers: { authorization: `Bearer ${session.apiKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    connectTimeout: 15_000,
  });
  if (response.status === 401 || response.status === 403) onUnauthorized();
  if (response.status < 200 || response.status >= 300) {
    let code = `http_${response.status}`;
    let message = response.statusText || "Request failed";
    try {
      const parsed = JSON.parse(response.text) as { code?: string; message?: string; error?: string };
      code = parsed.code ?? parsed.error ?? code;
      message = parsed.message ?? parsed.error ?? message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, code, message);
  }
  return JSON.parse(response.text) as T;
}

const enc = encodeURIComponent;

export const api = {
  // boards
  listBoards: () => call<Board[]>("GET", "boards"),
  createBoard: (input: { name: string; description?: string }) => call<Board>("POST", "boards", input),
  updateBoard: (id: string, patch: { name?: string; description?: string | null; spaceId?: string | null }) => call<Board>("PATCH", `boards/${enc(id)}`, patch),
  deleteBoard: (id: string) => call<{ ok: true }>("DELETE", `boards/${enc(id)}`),

  // pins
  listPins: (boardId?: string, tag?: string) => call<Pin[]>("GET", `pins?${new URLSearchParams({ ...(boardId ? { boardId } : {}), ...(tag ? { tag } : {}) })}`),
  getPin: (id: string) => call<Pin>("GET", `pins/${enc(id)}`),
  createPin: (input: { boardId: string; url?: string | null; note?: string; title?: string; tags?: string[] }) => call<Pin>("POST", "pins", input),
  updatePin: (
    id: string,
    patch: { boardId?: string; title?: string | null; description?: string | null; note?: string | null; url?: string; tags?: string[] },
  ) => call<Pin>("PATCH", `pins/${enc(id)}`, patch),
  refreshPin: (id: string) => call<Pin>("POST", `pins/${enc(id)}/refresh`),
  deletePin: (id: string) => call<{ ok: true }>("DELETE", `pins/${enc(id)}`),
  listTags: () => call<{ tag: string; count: number }[]>("GET", "tags"),

  // settings + share
  getSettings: () => call<Settings>("GET", "settings"),
  updateSettings: (defaultBoardId: string | null) => call<Settings>("PATCH", "settings", { defaultBoardId }),
  shareSave: (input: { url: string; note?: string }) => call<Pin>("POST", "share", input),
  previewMetadata: async (url: string) => {
    try {
      return await call<MetadataPreview>("POST", "metadata/preview", { url });
    } catch (cause) {
      const message = cause instanceof ApiError && cause.code !== "fetch_failed" ? cause.message : "Could not fetch that URL";
      throw new ApiError(400, "fetch_failed", message);
    }
  },

  // bookmark folders
  listBookmarkFolders: () => call<BookmarkFolder[]>("GET", "bookmark-folders"),
  createBookmarkFolder: (input: { name: string; parentId?: string | null }) => call<BookmarkFolder>("POST", "folders", input),
  updateBookmarkFolder: (id: string, patch: { name?: string; parentId?: string | null }) => call<BookmarkFolder>("PATCH", `folders/${enc(id)}`, patch),
  moveBookmarkFolder: (id: string, parentId: string | null, position: number) =>
    call<BookmarkFolder>("POST", `folders/${enc(id)}/move`, { parentId, position }),
  deleteBookmarkFolder: (id: string) => call<{ ok: true }>("DELETE", `folders/${enc(id)}`),

  // bookmarks
  getBookmarkState: () => call<BookmarkState>("GET", "bookmark-state"),
  listBookmarks: (folderId?: string) => call<Bookmark[]>("GET", `bookmarks${folderId ? `?folderId=${enc(folderId)}` : ""}`),
  createBookmark: (input: { folderId?: string | null; url: string; title?: string; description?: string }) => call<Bookmark>("POST", "bookmarks", input),
  updateBookmark: (id: string, patch: { folderId?: string | null; url?: string; title?: string | null; description?: string | null }) =>
    call<Bookmark>("PATCH", `bookmarks/${enc(id)}`, patch),
  deleteBookmark: (id: string) => call<{ ok: true }>("DELETE", `bookmarks/${enc(id)}`),

  // sync
  changes: (since: number) => call<SyncChanges>("GET", `sync/changes?since=${Math.max(0, Math.floor(since))}`),
  push: (ops: PushOp[]) => call<PushResult>("POST", "sync/push", { ops }),
  restoreDeleted: (input: { bookmarkIds?: string[]; folderIds?: string[] }) => call<{ restored: number }>("POST", "sync/deleted/restore", input),
  purgeDeleted: (input: { bookmarkIds?: string[]; folderIds?: string[] }) => call<{ purged: number }>("POST", "sync/deleted/purge", input),
};

export const newId = () => ulid();
