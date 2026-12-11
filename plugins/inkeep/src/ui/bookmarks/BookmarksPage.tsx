import { useMemo } from "react";
import { usePageHeader } from "../shell/usePageHeader";
import { useBookmarksPage } from "./hooks/useBookmarksPage";
import type { BookmarkSelection } from "./hooks/useBookmarks";
import { FolderList } from "./partials/FolderList";
import { BookmarkRow, Button } from "@twodb/blocks";
import { toBookmarkRow } from "../lib/mappers";
import { AddBookmarkDialog } from "./AddBookmarkDialog";
import { EditBookmarkDialog } from "./EditBookmarkDialog";
import { Bookmark } from "lucide-react";

/** Bookmarks page: folder rail + simple link list. */
export function BookmarksPage({ selection, onSelect }: { selection: BookmarkSelection; onSelect: (sel: BookmarkSelection) => void }) {
  const state = useBookmarksPage({ selection, select: onSelect });

  const totalCount = useMemo(() => state.folders.reduce((s, f) => s + f.bookmarkCount, 0), [state.folders]);

  const title = selection === "all" ? "All bookmarks" : selection === "unfiled" ? "Unfiled" : (state.selectedFolder?.name ?? "Bookmarks");

  usePageHeader({
    title,
    subtitle: `${state.bookmarks.length} bookmark${state.bookmarks.length === 1 ? "" : "s"}`,
    actionLabel: "Add bookmark",
    onAction: () => state.setAddOpen(true),
  });

  return (
    <div className="flex h-full min-h-0">
      <FolderList
        folders={state.folders}
        loading={state.foldersLoading}
        selection={selection}
        totalCount={totalCount}
        onSelect={state.select}
        onCreateFolder={state.createFolder}
        onRenameFolder={state.renameFolder}
        onMoveFolder={state.moveFolder}
        onDeleteFolder={state.deleteFolder}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4">
        {state.bookmarksLoading && state.bookmarks.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-ink-muted">Loading bookmarks…</div>
        ) : state.bookmarksError ? (
          <div className="flex flex-1 items-center justify-center text-sm text-destructive">{state.bookmarksError}</div>
        ) : state.bookmarks.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
            <Bookmark className="size-10 text-ink-muted" />
            <p className="text-sm text-ink-muted">No bookmarks here yet.</p>
            <Button variant="ghost" size="sm" onClick={() => state.setAddOpen(true)}>
              Add your first bookmark →
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {state.bookmarks.map((bookmark) => (
              <BookmarkRow
                key={bookmark.id}
                bookmark={toBookmarkRow(bookmark)}
                onEdit={() => state.setEditing(bookmark)}
                onDelete={() => {
                  if (window.confirm("Delete this bookmark?")) void state.deleteBookmark(bookmark.id);
                }}
              />
            ))}
          </div>
        )}
      </div>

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
    </div>
  );
}
