import { useEffect, useState } from "react";
import { Button, IconButton, PageToolbar, PluginSurface, SidebarPanel, SidebarRow } from "@twodb/blocks";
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
    bookmarksView.kind === "bookmarks" ? (bookmarksView as { selection?: BookmarkSelection }).selection ?? "all" : "all";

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

  return (
    <PluginSurface className="flex min-h-0">
      <SidebarPanel
        heading="Inkeep"
        action={
          <IconButton label="New board" size="sm" onClick={() => tp.setCreateBoardOpen(true)}>
            <Plus />
          </IconButton>
        }
      >
        <nav className="flex flex-col gap-0.5">
          <SidebarRow icon={<Globe strokeWidth={1.5} />} label="All pins" active={tp.view.kind === "all"} onClick={() => tp.setView({ kind: "all" })} />
          <SidebarRow
            icon={<LayoutGrid strokeWidth={1.5} />}
            label="Bookmarks"
            active={tp.view.kind === "bookmarks"}
            onClick={() => {
              setBookmarksView({ kind: "bookmarks" });
              tp.setView({ kind: "bookmarks" });
            }}
          />
          <SidebarRow icon={<Trash2 strokeWidth={1.5} />} label="Deleted" active={tp.view.kind === "deleted"} onClick={() => tp.setView({ kind: "deleted" })} />
          <SidebarRow icon={<Settings strokeWidth={1.5} />} label="Settings" active={tp.view.kind === "settings"} onClick={() => tp.setView({ kind: "settings" })} />
        </nav>

        <div className="mt-4 mb-2 px-2.5 font-sans text-[11px] font-semibold tracking-wider text-ink-muted/60 uppercase">Boards</div>
        <nav className="flex flex-col gap-0.5">
          {tp.boards.map((b) => (
            <SidebarRow
              key={b.id}
              icon={<LayoutGrid strokeWidth={1.5} />}
              label={b.name}
              badge={b.pinCount || undefined}
              active={tp.view.kind === "board" && tp.view.boardId === b.id}
              onClick={() => tp.setView({ kind: "board", boardId: b.id })}
            />
          ))}
          {tp.boardsLoading && <p className="px-2.5 py-1 text-xs text-ink-muted">Loading…</p>}
          {tp.boardsError && <p className="px-2.5 py-1 text-xs text-destructive">{tp.boardsError}</p>}
        </nav>
      </SidebarPanel>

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
