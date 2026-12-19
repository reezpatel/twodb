import { Bookmark as BookmarkIcon, FolderOpen } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { EmptyState } from "../../ui/empty-state/empty-state";
import { BookmarkRow } from "../bookmark-row";
import { FolderTreePanel } from "../folder-tree";
import type { FolderSelection } from "../folder-tree";
import type { InkeepConsoleBookmark, InkeepConsoleFolderTreeState } from "./types";

export interface InkeepConsoleFolderRailProps extends InkeepConsoleFolderTreeState {
  selection: FolderSelection;
  onSelect: (selection: FolderSelection) => void;
  onCreate: (name: string, parentId: string | null) => Promise<unknown>;
  onRename: (id: string, name: string) => Promise<unknown>;
  onDelete: (id: string, name: string) => void;
}

/** Nested folder navigation adapted to the shared collapsible folder tree. */
function InkeepConsoleFolderRail({
  tree,
  loading,
  error,
  totalCount,
  unfiledCount,
  selection,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  dnd,
}: InkeepConsoleFolderRailProps) {
  return (
    <div className="flex min-h-0 shrink-0 flex-col">
      <FolderTreePanel
        tree={tree}
        selection={selection}
        totalCount={totalCount}
        loading={loading}
        onSelect={onSelect}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
        dnd={dnd}
      />
      {unfiledCount !== undefined ? <span className="sr-only">{unfiledCount} unfiled bookmarks</span> : null}
      {error ? (
        <div role="alert" className="w-64 border-t border-outline bg-paper px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export interface InkeepConsoleBookmarksListProps {
  bookmarks: InkeepConsoleBookmark[];
  loading?: boolean;
  error?: string | null;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onAdd: () => void;
}

/** The bookmark list independently exposes loading, error, and empty states. */
function InkeepConsoleBookmarksList({ bookmarks, loading, error, onEdit, onDelete, onAdd }: InkeepConsoleBookmarksListProps) {
  if (loading && bookmarks.length === 0) {
    return <EmptyState size="fill" icon={<BookmarkIcon />} title="Loading bookmarks…" />;
  }
  if (error) {
    return <EmptyState size="fill" role="alert" title="Couldn’t load bookmarks" description={error} />;
  }
  if (bookmarks.length === 0) {
    return (
      <EmptyState
        size="fill"
        icon={<BookmarkIcon />}
        title="No bookmarks here yet."
        action={
          <Button variant="ghost" size="sm" onClick={onAdd}>
            Add your first bookmark →
          </Button>
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {bookmarks.map((bookmark) => (
        <BookmarkRow key={bookmark.id} bookmark={bookmark} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </div>
  );
}

export interface InkeepConsoleBookmarksScreenProps extends InkeepConsoleBookmarksListProps {
  selection: FolderSelection;
  folderName?: string;
  folders: InkeepConsoleFolderTreeState;
  onSelectFolder: (selection: FolderSelection) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<unknown>;
  onRenameFolder: (id: string, name: string) => Promise<unknown>;
  onDeleteFolder: (id: string, name: string) => void;
}

/** All bookmarks, Unfiled, or any nested folder selection. */
function InkeepConsoleBookmarksScreen({
  bookmarks,
  loading,
  error,
  onEdit,
  onDelete,
  onAdd,
  selection,
  folderName,
  folders,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: InkeepConsoleBookmarksScreenProps) {
  return (
    <div className="flex h-full min-h-0 flex-1" data-folder-name={folderName}>
      <InkeepConsoleFolderRail
        {...folders}
        selection={selection}
        onSelect={onSelectFolder}
        onCreate={onCreateFolder}
        onRename={onRenameFolder}
        onDelete={onDeleteFolder}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4">
        {selection !== "all" && selection !== "unfiled" ? (
          <div className="mb-3 flex items-center gap-1.5 text-xs text-ink-muted sm:hidden">
            <FolderOpen className="size-3.5" />
            {folderName ?? "Folder"}
          </div>
        ) : null}
        <InkeepConsoleBookmarksList bookmarks={bookmarks} loading={loading} error={error} onEdit={onEdit} onDelete={onDelete} onAdd={onAdd} />
      </div>
    </div>
  );
}

export { InkeepConsoleBookmarksList, InkeepConsoleBookmarksScreen, InkeepConsoleFolderRail };
