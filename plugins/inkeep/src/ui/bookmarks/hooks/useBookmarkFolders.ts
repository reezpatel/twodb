import { useCallback, useEffect, useState } from "react";
import type { BookmarkFolder } from "../../lib/inkeep-client";
import { useInkeep } from "../../state/InkeepProvider";

/** Business hook: bookmark folder list + create/update/delete (folders can nest via parentId). */
export function useBookmarkFolders() {
  const { client } = useInkeep();
  const [folders, setFolders] = useState<BookmarkFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      setFolders(await client.listBookmarkFolders());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const createFolder = useCallback(
    async (name: string, parentId?: string | null) => {
      const folder = await client.createBookmarkFolder({ name, parentId: parentId ?? null });
      setFolders((prev) => [...prev, folder]);
      return folder;
    },
    [client],
  );

  const updateFolder = useCallback(
    async (id: string, patch: { name?: string; parentId?: string | null }) => {
      const folder = await client.updateBookmarkFolder(id, patch);
      setFolders((prev) => prev.map((f) => (f.id === id ? folder : f)));
      return folder;
    },
    [client],
  );

  /** Drag-and-drop move/reorder; reload to re-sort the whole tree. */
  const moveFolder = useCallback(
    async (id: string, parentId: string | null, position: number) => {
      await client.moveBookmarkFolder(id, parentId, position);
      await reload();
    },
    [client, reload],
  );

  const deleteFolder = useCallback(
    async (id: string) => {
      await client.deleteBookmarkFolder(id);
      setFolders((prev) => prev.filter((f) => f.id !== id));
    },
    [client],
  );

  return { folders, loading, error, reload, createFolder, updateFolder, moveFolder, deleteFolder };
}

