/** Shapes shared by the sync engine, the Chrome adapter and the UIs. */

/** A browser bookmark node, flattened. `root` marks the two synced browser roots. */
export interface LocalNode {
  id: string;
  parentId: string | null;
  title: string;
  /** undefined = folder. */
  url?: string;
  index: number;
  root?: "bar" | "other";
}

export interface LocalStore {
  list(): Promise<LocalNode[]>;
  create(parentId: string, index: number | undefined, node: { title: string; url?: string }): Promise<string>;
  update(id: string, patch: { title?: string; url?: string }): Promise<void>;
  move(id: string, parentId: string, index?: number): Promise<void>;
  /** Removes a node and its whole subtree. */
  remove(id: string): Promise<void>;
}

export interface SyncFolder {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  rev: number;
  deleted: boolean;
}
export interface SyncBookmark {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  position: number;
  rev: number;
  deleted: boolean;
}
export interface Changes {
  deletedFolderId: string;
  rev: number;
  full: boolean;
  folders: SyncFolder[];
  bookmarks: SyncBookmark[];
}

export type PushOp =
  | { op: "createFolder"; id: string; name: string; parentId: string | null; position?: number }
  | { op: "createBookmark"; id: string; url: string; title?: string | null; folderId: string | null; position?: number }
  | { op: "updateFolder"; id: string; name?: string; parentId?: string | null; position?: number }
  | { op: "updateBookmark"; id: string; url?: string; title?: string | null; folderId?: string | null; position?: number }
  | { op: "deleteFolder"; id: string }
  | { op: "deleteBookmark"; id: string };

export interface RemoteApi {
  changes(since: number): Promise<Changes>;
  push(ops: PushOp[]): Promise<{ errors: { index: number; error: string }[] }>;
}

/** What we remember about an item as of the last successful sync (the "snapshot"). */
export interface SnapEntry {
  chromeId: string;
  /** Server parent id; null = server top level. */
  parentId: string | null;
  title: string;
  url: string | null;
  folder: boolean;
  position: number;
}

export interface SyncState {
  /** new → (import done) imported → ready */
  phase: "new" | "imported" | "ready";
  lastRev: number;
  /** Server id → last synced state. Includes the two root folders (bar/other). */
  snap: Record<string, SnapEntry>;
  importFolderId: string | null;
  cycles: number;
  lastSyncAt: number | null;
  lastError: string | null;
  lastStats: SyncStats | null;
}

export interface SyncStats {
  pulled: { created: number; updated: number; removed: number };
  pushed: { created: number; updated: number; removed: number };
  conflicts: number;
  errors: string[];
}

export const emptyState = (): SyncState => ({
  phase: "new",
  lastRev: 0,
  snap: {},
  importFolderId: null,
  cycles: 0,
  lastSyncAt: null,
  lastError: null,
  lastStats: null,
});

export interface Config {
  base: string;
  apiKey: string;
  workspaceId: string;
  workspaceName: string;
  userName: string;
  machine: string;
}
