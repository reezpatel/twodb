import { useCallback, useMemo, useState } from "react";
import type { Bookmark } from "../../lib/inkeep-client";
import type { BookmarkSelection } from "./useBookmarks";
import { useInkeep } from "../../state/InkeepProvider";
import { useBookmarkFolders } from "./useBookmarkFolders";
import { useBookmarks } from "./useBookmarks";

interface BookmarksView {
  selection: BookmarkSelection;
  select: (sel: BookmarkSelection) => void;
}

/** Holding hook for BookmarksPage: folders + bookmarks + dialogs. The selection lives in the
 * provider's view (board-style state routing, no URL hash in the console). */
export function useBookmarksPage(navigate: BookmarksView) {
  const { client } = useInkeep();
  const folders = useBookmarkFolders();
  const bookmarks = useBookmarks(navigate.selection);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Bookmark | null>(null);

  const selectedFolder = useMemo(
    () => (navigate.selection === "all" || navigate.selection === "unfiled" ? undefined : folders.folders.find((f) => f.id === navigate.selection)),
    [navigate.selection, folders.folders],
  );

  const select = navigate.select;

  const createFolder = useCallback(
    async (name: string, parentId?: string | null) => {
      const folder = await folders.createFolder(name, parentId);
      select(folder.id);
      return folder;
    },
    [folders, select],
  );

  const renameFolder = useCallback(async (id: string, name: string) => folders.updateFolder(id, { name }), [folders]);

  const moveFolder = useCallback(
    async (id: string, parentId: string | null, position: number) => {
      await folders.moveFolder(id, parentId, position);
      await bookmarks.reload(); // subtree contents can change when a folder moves
    },
    [folders, bookmarks],
  );

  const deleteFolder = useCallback(
    async (id: string) => {
      await folders.deleteFolder(id);
      if (navigate.selection === id) select("all");
    },
    [folders, navigate.selection, select],
  );

  const createBookmark = useCallback(
    async (input: { folderId?: string | null; url: string; title?: string; description?: string }) => {
      const bookmark = await bookmarks.createBookmark(input);
      await folders.reload(); // counts changed
      return bookmark;
    },
    [bookmarks, folders],
  );

  const updateBookmark = useCallback(
    async (id: string, patch: { folderId?: string | null; url?: string; title?: string | null; description?: string | null }) => {
      const bookmark = await bookmarks.updateBookmark(id, patch);
      await folders.reload();
      return bookmark;
    },
    [bookmarks, folders],
  );

  const deleteBookmark = useCallback(
    async (id: string) => {
      await bookmarks.deleteBookmark(id);
      await folders.reload();
    },
    [bookmarks, folders],
  );

  return {
    client,
    folders: folders.folders,
    foldersLoading: folders.loading,
    foldersError: folders.error,
    createFolder,
    renameFolder,
    moveFolder,
    deleteFolder,
    selection: navigate.selection,
    selectedFolder,
    select,
    bookmarks: bookmarks.bookmarks,
    bookmarksLoading: bookmarks.loading,
    bookmarksError: bookmarks.error,
    createBookmark,
    updateBookmark,
    deleteBookmark,
    addOpen,
    setAddOpen,
    editing,
    setEditing,
  };
}
