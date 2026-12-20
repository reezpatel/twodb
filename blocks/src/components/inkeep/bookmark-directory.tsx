import { ChevronRight, Folder, FolderOpen, FolderPlus, Globe, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { MenuButton } from "../design-elements/atoms/menu-button/menu-button";
import { EmptyState } from "../ui/empty-state/empty-state";
import { IconButton } from "../ui/icon-button/icon-button";
import { Breadcrumb, type BreadcrumbItem } from "../design-elements/atoms/breadcrumb/breadcrumb";
import type { InkeepConsoleBookmark } from "./console/types";

export interface InkeepBookmarkDirectoryRow {
  id: string;
  name: string;
  count?: number;
  bookmarkCount?: number;
  children?: InkeepBookmarkDirectoryRow[];
  /** Optional richer tree nodes retain their nested children on desktop. */
}

/** Folder and bookmark rows share a single flat, edge-to-edge list on small screens. */
export function InkeepBookmarkMobileList({
  folders,
  bookmarks,
  loading,
  error,
  breadcrumb,
  onOpenFolder,
  onOpenBookmark,
  onRenameFolder,
  onDeleteFolder,
  onEditBookmark,
  onDeleteBookmark,
  onAddBookmark,
  onAddFolder,
  trailing,
}: {
  folders: InkeepBookmarkDirectoryRow[];
  bookmarks: InkeepConsoleBookmark[];
  loading?: boolean;
  error?: string | null;
  breadcrumb: BreadcrumbItem[];
  onOpenFolder: (id: string) => void;
  onOpenBookmark?: (id: string, url: string) => void;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string, name: string) => void;
  onEditBookmark: (id: string) => void;
  onDeleteBookmark: (id: string) => void;
  onAddBookmark: () => void;
  onAddFolder: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <div data-slot="bookmark-directory" className="flex min-h-0 flex-1 flex-col">
      {breadcrumb ? (
        <div className="flex min-h-10 shrink-0 items-center gap-1 border-b border-outline px-3">
          <Breadcrumb items={breadcrumb} className="min-w-0 flex-1" />
          <IconButton label="New folder" size="sm" onClick={onAddFolder}>
            <FolderPlus />
          </IconButton>
          {trailing}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && folders.length === 0 && bookmarks.length === 0 ? <EmptyState size="fill" title="Loading bookmarks…" /> : null}
        {error ? <EmptyState size="fill" role="alert" title="Couldn’t load bookmarks" description={error} /> : null}
        {!loading && !error && folders.length === 0 && bookmarks.length === 0 ? (
          <EmptyState
            size="fill"
            icon={<FolderOpen />}
            title="This folder is empty."
            action={
              <Button variant="ghost" size="sm" onClick={onAddBookmark}>
                Add a bookmark →
              </Button>
            }
          />
        ) : null}
        {!error
          ? folders.map((folder) => (
              <article key={folder.id} data-slot="bookmark-folder-row" className="group flex min-h-16 items-center gap-3 border-b border-outline/60 px-4 py-3">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
                  onClick={() => onOpenFolder(folder.id)}
                >
                  <Folder className="size-5 shrink-0 text-ink-muted" strokeWidth={1.5} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{folder.name}</span>
                    {folder.count !== undefined ? (
                      <span className="mt-0.5 block text-xs text-ink-muted">
                        {folder.count} bookmark{folder.count === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-muted" />
                </button>
                <MenuButton
                  aria-label={`Folder actions: ${folder.name}`}
                  icon={<MoreHorizontal />}
                  items={[
                    { label: "Rename folder", icon: <Pencil />, onSelect: () => onRenameFolder(folder.id, folder.name) },
                    { label: "Delete folder", icon: <Trash2 />, destructive: true, onSelect: () => onDeleteFolder(folder.id, folder.name) },
                  ]}
                />
              </article>
            ))
          : null}
        {!error
          ? bookmarks.map((bookmark) => (
              <article key={bookmark.id} data-slot="bookmark-row" className="group flex min-h-16 items-center gap-3 border-b border-outline/60 px-4 py-3">
                <a
                  href={bookmark.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 flex-1 items-center gap-3 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
                  onClick={
                    onOpenBookmark
                      ? (event) => {
                          event.preventDefault();
                          onOpenBookmark(bookmark.id, bookmark.url);
                        }
                      : undefined
                  }
                >
                  {bookmark.faviconSrc ? (
                    <img src={bookmark.faviconSrc} alt="" className="size-5 shrink-0 rounded-sm" loading="lazy" />
                  ) : (
                    <Globe className="size-5 shrink-0 text-ink-muted" strokeWidth={1.5} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{bookmark.title}</span>
                    <span className="mt-0.5 block truncate text-xs text-ink-muted">{bookmark.hostLabel}</span>
                  </span>
                </a>
                <MenuButton
                  aria-label={`Bookmark actions: ${bookmark.title}`}
                  icon={<MoreHorizontal />}
                  items={[
                    { label: "Edit bookmark", icon: <Pencil />, onSelect: () => onEditBookmark(bookmark.id) },
                    { label: "Delete bookmark", icon: <Trash2 />, destructive: true, onSelect: () => onDeleteBookmark(bookmark.id) },
                  ]}
                />
              </article>
            ))
          : null}
      </div>
    </div>
  );
}
