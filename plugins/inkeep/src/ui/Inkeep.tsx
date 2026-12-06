import { useEffect, useState } from "react";
import { Button } from "@twodb/blocks";
import { Globe, LayoutGrid, Plus, Settings } from "lucide-react";
import { useInkeep, type ViewKind } from "./state/InkeepProvider";
import { useHeader } from "./shell/HeaderContext";
import { BoardsPage } from "./boards/BoardsPage";
import { BookmarksPage } from "./bookmarks/BookmarksPage";
import { SettingsPage } from "./settings/SettingsPage";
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
    }
  })();

  return (
    <div className="inkeep-plugin flex h-full min-h-0">
      <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-outline/50 bg-card/50 p-3">
        <div className="mb-2 flex items-center justify-between pr-1">
          <span className="px-2.5 font-sans text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/50">Inkeep</span>
          <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => tp.setCreateBoardOpen(true)} aria-label="New board">
            <Plus className="size-3.5" />
          </Button>
        </div>

        <nav className="flex flex-col gap-0.5">
          <NavItem
            icon={<Globe className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />}
            label="All pins"
            active={tp.view.kind === "all"}
            onClick={() => tp.setView({ kind: "all" })}
          />
          <NavItem
            icon={<LayoutGrid className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />}
            label="Bookmarks"
            active={tp.view.kind === "bookmarks"}
            onClick={() => {
              setBookmarksView({ kind: "bookmarks" });
              tp.setView({ kind: "bookmarks" });
            }}
          />
          <NavItem
            icon={<Settings className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />}
            label="Settings"
            active={tp.view.kind === "settings"}
            onClick={() => tp.setView({ kind: "settings" })}
          />
        </nav>

        <div className="mt-4 mb-2 flex items-center justify-between pr-1">
          <span className="px-2.5 font-sans text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/50">Boards</span>
        </div>
        <nav className="flex flex-col gap-0.5">
          {tp.boards.map((b) => (
            <NavItem
              key={b.id}
              icon={<LayoutGrid className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />}
              label={b.name}
              badge={b.pinCount || undefined}
              active={tp.view.kind === "board" && tp.view.boardId === b.id}
              onClick={() => tp.setView({ kind: "board", boardId: b.id })}
            />
          ))}
          {tp.boardsLoading && <p className="px-2.5 py-1 text-xs text-ink-muted">Loading…</p>}
          {tp.boardsError && <p className="px-2.5 py-1 text-xs text-destructive">{tp.boardsError}</p>}
        </nav>
      </aside>

      <main className="inkeep-scroll flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-outline bg-paper/95 px-4 backdrop-blur sm:gap-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-semibold leading-tight text-ink">{header.config.title}</h1>
            {header.config.subtitle ? <p className="truncate text-xs leading-tight text-ink-muted">{header.config.subtitle}</p> : null}
          </div>
          {header.config.actionLabel && header.config.onAction ? (
            <Button size="sm" onClick={header.config.onAction} className="shrink-0">
              <Plus className="size-4" />
              <span className="hidden sm:inline">{header.config.actionLabel}</span>
            </Button>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </main>
    </div>
  );
}

function NavItem({
  icon,
  label,
  badge,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex w-full items-center justify-between gap-2 rounded-[8px] py-[7px] pr-2 pl-2.5 text-left outline-none transition-colors ${
        active ? "bg-stone text-ink" : "text-muted-foreground hover:bg-paper-grid hover:text-ink"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {icon}
        <span className="truncate text-[13px] font-light leading-none">{label}</span>
      </span>
      {badge !== undefined && <span className="text-[11px] text-muted-foreground">{badge}</span>}
    </button>
  );
}

