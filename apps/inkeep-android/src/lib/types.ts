// Wire types for the Inkeep plugin's HTTP surface (`/apps/inkeep/*`). Mirrors the plugin's
// `src/server/domain.ts` DTOs (and `plugins/inkeep/src/ui/lib/inkeep-client.ts`) so the Android app
// and the console UI agree on shapes. The app talks to the gateway directly with a workspace API key,
// exactly like the Chrome extension.

export interface Board {
  id: string;
  spaceId: string | null;
  name: string;
  description: string | null;
  pinCount: number;
  createdBy: string | null;
  createdAt: string;
}

export type PinStatus = "pending" | "ok" | "error";

/** One uploaded asset of a pin — image incl. GIF, video, or any other file — with its short-lived presigned GET. */
export interface PinAsset {
  id: string;
  contentType: string;
  /** `file` = not rendered inline; shown as a file tile that opens the presigned URL. */
  kind: "image" | "video" | "file";
  size: number;
  fileName?: string | null;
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
  status: PinStatus;
  fetchError: string | null;
  fetchedAt: string | null;
  hasImage: boolean;
  hasFavicon: boolean;
  hasMedia: boolean;
  mediaContentType: string | null;
  /** Presigned GETs (≤ 15 min) — render directly with <img>/<video>. Null when the pin has no such asset. */
  mediaUrl: string | null;
  imageUrl: string | null;
  faviconUrl: string | null;
  /** Every uploaded asset in display order (shown as a carousel); mediaUrl mirrors assets[0].
   *  Absent from servers that predate the asset list — consumers fall back to mediaUrl. */
  assets?: PinAsset[];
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
  /** Presigned GET (≤ 15 min). Not present on bookmarks that come from the sync feed rather than a list call. */
  faviconUrl?: string | null;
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

export interface Settings {
  defaultBoardId: string | null;
}

export interface BookmarkStateFolder extends BookmarkFolder {
  folderCount: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkStateBookmark extends Bookmark {
  position: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkState {
  rev: number;
  deletedFolderId: string;
  folders: BookmarkStateFolder[];
  bookmarks: BookmarkStateBookmark[];
}

export interface FolderChange {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkChange {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  position: number;
  rev: number;
  deleted: boolean;
}

export interface SyncChanges {
  deletedFolderId: string;
  rev: number;
  full: boolean;
  folders: FolderChange[];
  bookmarks: BookmarkChange[];
}

export type PushOp =
  | { op: "createFolder"; id: string; name: string; parentId: string | null; position?: number }
  | { op: "createBookmark"; id: string; url: string; title?: string | null; folderId: string | null; position?: number }
  | { op: "updateFolder"; id: string; name?: string; parentId?: string | null; position?: number }
  | { op: "updateBookmark"; id: string; url?: string; title?: string | null; folderId?: string | null; position?: number }
  | { op: "deleteFolder"; id: string }
  | { op: "deleteBookmark"; id: string };

export interface PushResult {
  errors: { index: number; error: string }[];
}

export interface Session {
  base: string;
  apiKey: string;
  workspaceId: string;
  workspaceName: string;
  userName: string;
}
