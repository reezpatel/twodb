import { useEffect, useState } from "react";
import { Button, PageToolbar, PluginSurface, Sidebar, type SidebarItem } from "@twodb/blocks";
import { Globe, LayoutGrid, Plus, Settings, Trash2 } from "lucide-react";
import { useInkeep, type ViewKind } from "./state/InkeepProvider";
import { useHeader } from "./shell/HeaderContext";
import { BoardsPage } from "./boards/BoardsPage";
import { BookmarksPage } from "./bookmarks/BookmarksPage";
import { SettingsPage } from "./settings/SettingsPage";
import { DeletedPage } from "./bookmarks/DeletedPage";
import type { BookmarkSelection } from "./bookmarks/hooks/useBookmarks";

const BOARD = "board:";

/** The console page owns outer chrome — the plugin renders its own sidebar + current view. */
export function Inkeep() {
  const tp = useInkeep();
  const header = useHeader();
  const [bookmarksView, setBookmarksView] = useState<ViewKind>({ kind: "bookmarks" });
  const bookmarksSelection: BookmarkSelection =
    bookmarksView.kind === "bookmarks" ? ((bookmarksView as { selection?: BookmarkSelection }).selection ?? "all") : "all";

  useEffect(() => {
    document.querySelector(".inkeep-scroll")?.scrollTo({ top: 0 });
  }, [tp.view]);

  const body = (() => {
    switch (tp.view.kind) {
      case "all":
      case "board":
        return <BoardsPage />;
      case "bookmarks":
        return (
          <BookmarksPage
            selection={bookmarksSelection}
            onSelect={(sel) => setBookmarksView({ kind: "bookmarks", ...(sel !== "all" ? { selection: sel } : {}) } as ViewKind)}
          />
        );
      case "settings":
        return <SettingsPage />;
      case "deleted":
        return <DeletedPage />;
    }
  })();

  const activeId = tp.view.kind === "board" ? `${BOARD}${tp.view.boardId}` : tp.view.kind;
  const navigationItems: SidebarItem[] = [
    { id: "all", icon: <Globe strokeWidth={1.5} />, label: "All pins", onSelect: () => tp.setView({ kind: "all" }) },
    {
      id: "bookmarks",
      icon: <LayoutGrid strokeWidth={1.5} />,
      label: "Bookmarks",
      onSelect: () => {
        setBookmarksView({ kind: "bookmarks" });
        tp.setView({ kind: "bookmarks" });
      },
    },
    { id: "deleted", icon: <Trash2 strokeWidth={1.5} />, label: "Deleted", onSelect: () => tp.setView({ kind: "deleted" }) },
    { id: "settings", icon: <Settings strokeWidth={1.5} />, label: "Settings", onSelect: () => tp.setView({ kind: "settings" }) },
  ];

  return (
    <PluginSurface className="flex min-h-0">
      <Sidebar
        title="Inkeep"
        actions={[{ id: "new-board", label: "New board", icon: <Plus />, onClick: () => tp.setCreateBoardOpen(true) }]}
        items={navigationItems}
        activeId={activeId}
        sections={[
          {
            id: "boards",
            label: "Boards",
            loading: tp.boardsLoading,
            error: tp.boardsError,
            empty: "No boards yet",
            items: tp.boards.map((board) => ({
              id: `${BOARD}${board.id}`,
              icon: <LayoutGrid strokeWidth={1.5} />,
              label: board.name,
              badge: board.pinCount || undefined,
              onSelect: () => tp.setView({ kind: "board", boardId: board.id }),
            })),
          },
        ]}
      />

      <main className="inkeep-scroll flex min-w-0 flex-1 flex-col overflow-y-auto">
        <PageToolbar
          title={header.config.title}
          subtitle={header.config.subtitle}
          actions={
            header.config.actionLabel && header.config.onAction ? (
              <Button size="sm" onClick={header.config.onAction}>
                <Plus />
                <span className="hidden sm:inline">{header.config.actionLabel}</span>
              </Button>
            ) : null
          }
        />
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </main>
    </PluginSurface>
  );
}
