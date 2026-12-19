// Bookmark sync with the server's change feed. Same contract as the extension (`RemoteApi`):
// pull `sync.changes { since }` into local state; push local edits as idempotent ops with
// client-generated ids and per-op error reporting. The cursor is the server `rev` after a pull.
import { useCallback, useEffect, useRef, useState } from "react";
import { load } from "@tauri-apps/plugin-store";
import { api, ApiError, newId } from "../lib/client";
import type { BookmarkChange, FolderChange, PushOp } from "../lib/types";
import { useApp } from "../state/AppProvider";

const STORE = "sync.json";
const CURSOR_KEY = "since";

/**
 * Local rows carry the server `rev` + `position` from the change feed (BookmarkChange/FolderChange),
 * which the plain Bookmark/BookmarkFolder DTOs omit. Everything the UI needs is here.
 */
export interface LocalBookmark {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  description: string | null;
  hasFavicon: boolean;
  createdBy: string | null;
  createdAt: string;
  position: number;
  rev: number;
  deleted: boolean;
}
export interface LocalFolder {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  bookmarkCount: number;
  systemKind: string | null;
  createdBy: string | null;
  createdAt: string;
  rev: number;
  deleted: boolean;
}

const SORT = (a: { position: number }, b: { position: number }) => a.position - b.position;

/** Feed rows → local rows (fields missing on the feed get neutral defaults). */
function toLocalFolder(c: FolderChange): LocalFolder {
  return {
    id: c.id,
    name: c.name,
    parentId: c.parentId,
    position: c.position,
    bookmarkCount: 0,
    systemKind: null,
    createdBy: null,
    createdAt: "",
    rev: c.rev,
    deleted: c.deleted,
  };
}
function toLocalBookmark(c: BookmarkChange): LocalBookmark {
  return {
    id: c.id,
    folderId: c.folderId,
    url: c.url,
    title: c.title,
    description: null,
    hasFavicon: false,
    createdBy: null,
    createdAt: "",
    position: c.position,
    rev: c.rev,
    deleted: c.deleted,
  };
}

export function useBookmarks() {
  const { dataVersion, toast } = useApp();
  const [folders, setFolders] = useState<LocalFolder[]>([]);
  const [bookmarks, setBookmarks] = useState<LocalBookmark[]>([]);
  const [deletedFolderId, setDeletedFolderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pushQueue = useRef<PushOp[]>([]);
  const pushing = useRef(false);

  const pull = useCallback(async () => {
    let since = 0;
    try {
      const store = await load(STORE, { autoSave: false });
      since = Number(store.get(CURSOR_KEY) ?? 0) || 0;
    } catch {
      since = 0;
    }
    const changes = await api.changes(since);
    // Apply the feed by id: `full` replaces local state, otherwise upsert each changed row (a
    // deleted row keeps its fields and is flagged so the Deleted view can offer restore).
    const apply = <T extends { id: string; position: number }>(prev: T[], changed: T[], full: boolean): T[] => {
      if (full) return [...changed].sort(SORT);
      const next = new Map(prev.map((row) => [row.id, row]));
      for (const row of changed) next.set(row.id, { ...(next.get(row.id) ?? {}), ...row } as T);
      return [...next.values()].sort(SORT);
    };
    setFolders((prev) => apply(prev, changes.folders.map(toLocalFolder), changes.full));
    setBookmarks((prev) => apply(prev, changes.bookmarks.map(toLocalBookmark), changes.full));
    setDeletedFolderId(changes.deletedFolderId);
    const store = await load(STORE, { autoSave: false });
    store.set(CURSOR_KEY, changes.rev);
    await store.save();
  }, []);

  const flush = useCallback(async () => {
    if (pushing.current || pushQueue.current.length === 0) return;
    pushing.current = true;
    const ops = pushQueue.current.splice(0, 200);
    try {
      const res = await api.push(ops);
      for (const e of res.errors) toast(`Push failed (${ops[e.index]?.op ?? e.index}): ${e.error}`, "error");
      await pull();
    } catch (e) {
      // Put them back at the front so nothing is lost; the next mutation/visibility retry resends.
      pushQueue.current.unshift(...ops);
      setError(e instanceof ApiError ? e.message : "Sync failed");
    } finally {
      pushing.current = false;
      if (pushQueue.current.length) void flush();
    }
  }, [pull, toast]);

  const enqueue = useCallback(
    (op: PushOp) => {
      pushQueue.current.push(op);
      void flush();
    },
    [flush],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await pull();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load bookmarks");
    } finally {
      setLoading(false);
    }
  }, [pull]);

  useEffect(() => {
    void refresh();
  }, [refresh, dataVersion]);

  // Re-pull when the app comes back to the foreground (the extension may have changed things).
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") void pull().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVis);
    const t = window.setInterval(() => void pull().catch(() => undefined), 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(t);
    };
  }, [pull]);

  // ---- mutations (optimistic; pushed idempotently) -------------------------------------------------

  const createFolder = useCallback(
    (name: string, parentId: string | null = null) => {
      const id = newId();
      const position = Math.max(0, ...folders.filter((f) => f.parentId === parentId).map((f) => f.position)) + 1;
      setFolders((prev) => [
        ...prev,
        { id, name, parentId, position, bookmarkCount: 0, systemKind: null, createdBy: null, createdAt: new Date().toISOString(), rev: 0, deleted: false },
      ]);
      enqueue({ op: "createFolder", id, name, parentId, position });
      return id;
    },
    [folders, enqueue],
  );

  const renameFolder = useCallback(
    (id: string, name: string) => {
      setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
      enqueue({ op: "updateFolder", id, name });
    },
    [enqueue],
  );

  const deleteFolder = useCallback(
    (id: string) => {
      setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, deleted: true } : f)));
      enqueue({ op: "deleteFolder", id });
    },
    [enqueue],
  );

  const createBookmark = useCallback(
    (url: string, title: string | null, folderId: string | null) => {
      const id = newId();
      const position = Math.max(0, ...bookmarks.filter((b) => b.folderId === folderId).map((b) => b.position)) + 1;
      setBookmarks((prev) => [
        ...prev,
        {
          id,
          folderId,
          url,
          title,
          description: null,
          hasFavicon: false,
          createdBy: null,
          createdAt: new Date().toISOString(),
          position: Math.max(0, ...prev.filter((b) => b.folderId === folderId).map((b) => b.position)) + 1,
          rev: 0,
          deleted: false,
        },
      ]);
      enqueue({ op: "createBookmark", id, url, title, folderId, position });
      return id;
    },
    [bookmarks, enqueue],
  );

  const updateBookmark = useCallback(
    (id: string, patch: { url?: string; title?: string | null; folderId?: string | null }) => {
      setBookmarks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
      enqueue({ op: "updateBookmark", id, ...patch });
    },
    [enqueue],
  );

  const deleteBookmark = useCallback(
    (id: string) => {
      setBookmarks((prev) => prev.map((b) => (b.id === id ? { ...b, deleted: true } : b)));
      enqueue({ op: "deleteBookmark", id });
    },
    [enqueue],
  );

  const restore = useCallback(
    async (ids: { bookmarkIds?: string[]; folderIds?: string[] }) => {
      await api.restoreDeleted(ids);
      toast("Restored", "success");
      await pull();
    },
    [pull, toast],
  );

  const purge = useCallback(
    async (ids: { bookmarkIds?: string[]; folderIds?: string[] }) => {
      await api.purgeDeleted(ids);
      toast("Deleted permanently", "info");
      await pull();
    },
    [pull, toast],
  );

  const liveFolders = folders.filter((f) => !f.deleted && f.systemKind === null);
  const liveBookmarks = bookmarks.filter((b) => !b.deleted);
  const deletedBookmarks = bookmarks.filter((b) => b.deleted);
  const deletedFolders = folders.filter((f) => f.deleted && f.systemKind === null);

  return {
    folders: liveFolders,
    bookmarks: liveBookmarks,
    deletedBookmarks,
    deletedFolders,
    deletedFolderId,
    loading,
    error,
    refresh,
    createFolder,
    renameFolder,
    deleteFolder,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    restore,
    purge,
  };
}
