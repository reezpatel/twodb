import { Bookmark as BookmarkIcon } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { EmptyState } from "../../ui/empty-state/empty-state";
import { BookmarkRow } from "../bookmark-row";
import { FolderTreePanel } from "../folder-tree";
import type { FolderSelection } from "../folder-tree";
import type { InkeepConsoleBookmark, InkeepConsoleFolderTreeState } from "./types";
import { InkeepBookmarkMobileList } from "../bookmark-directory";
import { useLargeViewport } from "../../appshell/use-large-viewport";
import type { FolderTreeNode } from "../folder-tree";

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
  onRequestAddFolder?: () => void;
  onRequestRenameFolder?: (id: string, name: string) => void;
}

/** Desktop tree or a mobile directory of immediate-child folders and bookmarks. */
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
  onRequestAddFolder,
  onRequestRenameFolder,
}: InkeepConsoleBookmarksScreenProps) {
  const isLarge = useLargeViewport();
  if (!isLarge) {
    const visibleFolders = selection === "unfiled" ? [] : findFolders(folders.tree, selection);
    const breadcrumb = folderBreadcrumb(folders.tree, selection, onSelectFolder);
    return (
      <InkeepBookmarkMobileList
        folders={visibleFolders}
        bookmarks={bookmarks.filter((bookmark) => selection === "unfiled" || (bookmark.folderId ?? null) === (selection === "all" ? null : selection))}
        loading={loading || folders.loading}
        error={error ?? folders.error}
        breadcrumb={breadcrumb}
        onOpenFolder={onSelectFolder}
        onAddFolder={onRequestAddFolder ?? (() => void onCreateFolder("New folder", selection === "all" || selection === "unfiled" ? null : selection))}
        onRenameFolder={onRequestRenameFolder ?? ((id, name) => void onRenameFolder(id, name))}
        onDeleteFolder={onDeleteFolder}
        onEditBookmark={onEdit}
        onDeleteBookmark={onDelete}
        onAddBookmark={onAdd}
      />
    );
  }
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
        <InkeepConsoleBookmarksList bookmarks={bookmarks} loading={loading} error={error} onEdit={onEdit} onDelete={onDelete} onAdd={onAdd} />
      </div>
    </div>
  );
}

function findFolders(tree: FolderTreeNode[], selection: string): FolderTreeNode[] {
  if (selection === "all") return tree;
  for (const folder of tree) {
    if (folder.id === selection) return folder.children;
    const nested = findFolders(folder.children, selection);
    if (nested.length || folder.children.some((child) => child.id === selection)) return nested;
  }
  return [];
}

function folderBreadcrumb(tree: FolderTreeNode[], selection: string, onSelect: (selection: string) => void) {
  const path: FolderTreeNode[] = [];
  const find = (nodes: FolderTreeNode[], trail: FolderTreeNode[]): boolean => {
    for (const node of nodes) {
      if (node.id === selection) {
        path.push(...trail, node);
        return true;
      }
      if (find(node.children, [...trail, node])) return true;
    }
    return false;
  };
  if (selection !== "all" && selection !== "unfiled") find(tree, []);
  return [
    { label: "All bookmarks", onClick: () => onSelect("all") },
    ...(selection === "unfiled"
      ? [{ label: "Unfiled" }]
      : path.map((folder, index) => ({ label: folder.name, ...(index < path.length - 1 ? { onClick: () => onSelect(folder.id) } : {}) }))),
  ];
}

export { InkeepConsoleBookmarksList, InkeepConsoleBookmarksScreen, InkeepConsoleFolderRail };
