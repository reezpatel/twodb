import { useCallback, useEffect, useState } from "react";
import type { Bookmark } from "../../lib/inkeep-client";
import { useInkeep } from "../../state/InkeepProvider";

/** Which slice of bookmarks to show: all, unfiled, or one folder. */
export type BookmarkSelection = "all" | "unfiled" | string;

/** Business hook: bookmarks for the current selection. */
export function useBookmarks(selection: BookmarkSelection) {
  const { client } = useInkeep();
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      setBookmarks(await client.listBookmarks(selection === "all" ? undefined : selection));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [client, selection]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const createBookmark = useCallback(
    async (input: { folderId?: string | null; url: string; title?: string; description?: string }) => {
      const bookmark = await client.createBookmark(input);
      await reload(); // selection-dependent; simplest correct refresh
      return bookmark;
    },
    [client, reload],
  );

  const updateBookmark = useCallback(
    async (id: string, patch: { folderId?: string | null; url?: string; title?: string | null; description?: string | null }) => {
      const bookmark = await client.updateBookmark(id, patch);
      await reload();
      return bookmark;
    },
    [client, reload],
  );

  const deleteBookmark = useCallback(
    async (id: string) => {
      await client.deleteBookmark(id);
      setBookmarks((prev) => prev.filter((b) => b.id !== id));
    },
    [client],
  );

  return { bookmarks, loading, error, reload, createBookmark, updateBookmark, deleteBookmark };
}

