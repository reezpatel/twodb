import type { BookmarkRowData } from "../bookmark-row";
import type { FolderTreeNode, FolderTreeDnd } from "../folder-tree";
import type { PinDetailData } from "../pin-detail";

export interface InkeepConsoleBoard {
  id: string;
  name: string;
  description?: string | null;
  pinCount: number;
}

export interface InkeepConsoleTag {
  tag: string;
  count: number;
}

export type InkeepConsoleView = { kind: "all" } | { kind: "board"; boardId: string } | { kind: "bookmarks" } | { kind: "deleted" } | { kind: "settings" };

export interface InkeepConsolePinDetail extends PinDetailData {
  id: string;
}

export interface InkeepConsolePinForm {
  mode: "link" | "upload";
  url: string;
  title: string;
  boardId: string;
  note: string;
  tags: string[];
  files: File[];
}

export interface InkeepConsoleLinkMetadata {
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
  imageSrc?: string | null;
  faviconSrc?: string | null;
}

export interface InkeepConsoleLinkPreviewState {
  status: "idle" | "loading" | "ok" | "error";
  metadata?: InkeepConsoleLinkMetadata | null;
  error?: string | null;
}

export interface InkeepConsoleCreatePinInput {
  boardId: string;
  url?: string | null;
  title?: string;
  note?: string;
  tags?: string[];
  files?: File[];
}

export interface InkeepConsoleEditPinValue {
  title: string;
  description: string;
  note: string;
  tags: string[];
  boardId: string;
}

export interface InkeepConsoleEditPinPatch {
  boardId?: string;
  title?: string | null;
  description?: string | null;
  note?: string | null;
  tags?: string[];
}

export interface InkeepConsoleBookmark extends BookmarkRowData {
  folderId?: string | null;
}

export interface InkeepConsoleBookmarkDraft {
  title: string;
  url: string;
  folderId: string | null;
}

export interface InkeepConsoleCreateBookmarkInput {
  url: string;
  folderId?: string | null;
}

export interface InkeepConsoleEditBookmarkPatch {
  folderId?: string | null;
  url?: string;
  title?: string | null;
  description?: string | null;
}

export interface InkeepConsoleFolderTreeState {
  tree: FolderTreeNode[];
  loading?: boolean;
  error?: string | null;
  totalCount: number;
  unfiledCount?: number;
  dnd?: FolderTreeDnd;
}

export type InkeepConsoleDeletedItem =
  | { id: string; kind: "folder"; title: string; url?: null; createdAt: string; createdLabel?: string }
  | { id: string; kind: "bookmark"; title: string; url: string; createdAt: string; createdLabel?: string };

export type InkeepConsolePurgeConfirmation = "selected" | "all" | null;

export interface InkeepConsoleDialogState {
  createBoard: boolean;
  createFolder: boolean;
  renameFolder: { id: string; name: string } | null;
  addPin: boolean;
  editPinId: string | null;
  addBookmark: boolean;
  editBookmarkId: string | null;
  deletePinId: string | null;
  deleteBookmarkId: string | null;
  deleteFolder: { id: string; name: string } | null;
  purgeDeleted: InkeepConsolePurgeConfirmation;
}

export const inkeepConsoleClosedDialogs: InkeepConsoleDialogState = {
  createBoard: false,
  createFolder: false,
  renameFolder: null,
  addPin: false,
  editPinId: null,
  addBookmark: false,
  editBookmarkId: null,
  deletePinId: null,
  deleteBookmarkId: null,
  deleteFolder: null,
  purgeDeleted: null,
};
