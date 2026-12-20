// Android renders an authoritative workspace snapshot. Browser-extension incremental sync stays
// separate; Android mutations still use idempotent sync.push and then refresh the snapshot.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, newId } from "../lib/client";
import type { BookmarkStateBookmark, BookmarkStateFolder, PushOp } from "../lib/types";
import { useApp } from "../state/AppProvider";

export interface LocalBookmark extends BookmarkStateBookmark {}
export interface LocalFolder extends BookmarkStateFolder {}

export function useBookmarks() {
  const { booted, session, dataVersion, toast } = useApp();
  const [folders, setFolders] = useState<LocalFolder[]>([]);
  const [bookmarks, setBookmarks] = useState<LocalBookmark[]>([]);
  const [deletedFolderId, setDeletedFolderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pushQueue = useRef<PushOp[]>([]);
  const pushing = useRef(false);

  const pull = useCallback(async () => {
    const state = await api.getBookmarkState();
    setFolders(state.folders);
    setBookmarks(state.bookmarks);
    setDeletedFolderId(state.deletedFolderId);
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
    if (!booted || !session) return;
    void refresh();
  }, [refresh, booted, session, dataVersion]);

  // Re-pull when the app comes back to the foreground (the extension may have changed things).
  useEffect(() => {
    const onVis = () => {
      if (booted && session && document.visibilityState === "visible") void pull().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVis);
    if (!booted || !session) return () => document.removeEventListener("visibilitychange", onVis);
    const t = window.setInterval(() => void pull().catch(() => undefined), 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(t);
    };
  }, [pull, booted, session]);

  // ---- mutations (optimistic; pushed idempotently) -------------------------------------------------

  const createFolder = useCallback(
    (name: string, parentId: string | null = null) => {
      const id = newId();
      const position = Math.max(0, ...folders.filter((f) => f.parentId === parentId).map((f) => f.position)) + 1;
      setFolders((prev) => [
        ...prev,
        {
          id,
          name,
          parentId,
          position,
          bookmarkCount: 0,
          folderCount: 0,
          systemKind: null,
          createdBy: null,
          createdAt: new Date().toISOString(),
          rev: 0,
          deleted: false,
        },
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
          faviconUrl: null,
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
