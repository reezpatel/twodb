import { InkeepConsoleBookmarksScreen, type FolderTreeDnd, type InkeepConsoleDeleteTarget } from "@twodb/blocks";
import { useMemo, useState } from "react";
import { usePageHeader } from "../shell/usePageHeader";
import { useBookmarksPage } from "./hooks/useBookmarksPage";
import type { BookmarkSelection } from "./hooks/useBookmarks";
import { useFolderDnd } from "./hooks/useFolderDnd";
import { toBookmarkFolderTree, toBookmarkRow } from "../lib/mappers";
import { AddBookmarkDialog } from "./AddBookmarkDialog";
import { EditBookmarkDialog } from "./EditBookmarkDialog";
import { DeleteConfirmation } from "../DeleteConfirmation";

/** Bookmarks page: controlled Blocks screen with the production nested-folder DnD binding. */
export function BookmarksPage({ selection, onSelect }: { selection: BookmarkSelection; onSelect: (sel: BookmarkSelection) => void }) {
  const state = useBookmarksPage({ selection, select: onSelect });
  const [deleteTarget, setDeleteTarget] = useState<InkeepConsoleDeleteTarget | null>(null);
  const totalCount = useMemo(() => state.folders.reduce((sum, folder) => sum + folder.bookmarkCount, 0), [state.folders]);
  const bookmarks = useMemo(() => state.bookmarks.map(toBookmarkRow), [state.bookmarks]);
  const tree = useMemo(() => toBookmarkFolderTree(state.folders), [state.folders]);
  const folderDndState = useFolderDnd(state.folders, state.moveFolder);
  const dnd: FolderTreeDnd = {
    stateFor: folderDndState.stateFor,
    bind: (id) => {
      const folder = state.folders.find((candidate) => candidate.id === id);
      return folder ? folderDndState.bind(folder) : {};
    },
  };
  const findBookmark = (id: string) => state.bookmarks.find((bookmark) => bookmark.id === id);
  const title = selection === "all" ? "All bookmarks" : selection === "unfiled" ? "Unfiled" : (state.selectedFolder?.name ?? "Bookmarks");

  usePageHeader({
    title,
    subtitle: `${state.bookmarks.length} bookmark${state.bookmarks.length === 1 ? "" : "s"}`,
    actionLabel: "Add bookmark",
    onAction: () => state.setAddOpen(true),
  });

  return (
    <>
      <InkeepConsoleBookmarksScreen
        bookmarks={bookmarks}
        loading={state.bookmarksLoading}
        error={state.bookmarksError}
        selection={selection}
        folderName={state.selectedFolder?.name}
        folders={{ tree, loading: state.foldersLoading, error: state.foldersError, totalCount, dnd }}
        onSelectFolder={state.select}
        onCreateFolder={state.createFolder}
        onRenameFolder={state.renameFolder}
        onDeleteFolder={(id, name) => setDeleteTarget({ kind: "folder", id, name })}
        onEdit={(id) => {
          const bookmark = findBookmark(id);
          if (bookmark) state.setEditing(bookmark);
        }}
        onDelete={(id) => {
          const bookmark = findBookmark(id);
          if (bookmark) setDeleteTarget({ kind: "bookmark", id, name: bookmark.title ?? bookmark.url });
        }}
        onAdd={() => state.setAddOpen(true)}
      />
      <AddBookmarkDialog
        open={state.addOpen}
        onOpenChange={state.setAddOpen}
        folders={state.folders}
        defaultFolderId={state.selectedFolder?.id ?? null}
        onCreate={state.createBookmark}
      />
      <EditBookmarkDialog
        bookmark={state.editing}
        folders={state.folders}
        onOpenChange={(open) => !open && state.setEditing(null)}
        onSave={state.updateBookmark}
      />
      <DeleteConfirmation
        target={deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onDeleteBookmark={state.deleteBookmark}
        onDeleteFolder={state.deleteFolder}
      />
    </>
  );
}
