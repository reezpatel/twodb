export interface BookmarkFolderDto {
  id: string;
  name: string;
  parentId: string | null;
  systemKind: string | null;
}
export interface BookmarkDto {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  createdAt: string;
}
export interface BoardDto { id: string; name: string }
export interface InkeepSettings { defaultBoardId: string | null }
export interface PinDto { id: string; boardId: string; url: string | null; status: string }

/** Contracts intentionally mirror the legacy sync DTOs; no generic RPC endpoint is exposed. */
export type ExtensionRoute =
  | { method: "GET"; path: "/sync/changes"; query: { since: string } }
  | { method: "POST"; path: "/sync/push" }
  | { method: "GET"; path: "/bookmark-folders" }
  | { method: "POST"; path: "/bookmarks" }
  | { method: "GET"; path: "/bookmarks" }
  | { method: "POST"; path: "/sync/deleted/restore" }
  | { method: "POST"; path: "/sync/deleted/purge" }
  | { method: "GET"; path: "/boards" }
  | { method: "GET"; path: "/settings" }
  | { method: "POST"; path: "/pins" };
