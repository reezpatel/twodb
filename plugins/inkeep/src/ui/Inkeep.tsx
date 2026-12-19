import { useEffect, useState } from "react";
import { InkeepConsoleShell } from "@twodb/blocks";
import { useInkeep, type ViewKind } from "./state/InkeepProvider";
import { useHeader } from "./shell/HeaderContext";
import { BoardsPage } from "./boards/BoardsPage";
import { BookmarksPage } from "./bookmarks/BookmarksPage";
import { SettingsPage } from "./settings/SettingsPage";
import { DeletedPage } from "./bookmarks/DeletedPage";
import { CreateBoardDialog } from "./boards/CreateBoardDialog";
import type { BookmarkSelection } from "./bookmarks/hooks/useBookmarks";

/** Production Console chrome with controlled Blocks navigation and header. */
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
            onSelect={(selection) => setBookmarksView({ kind: "bookmarks", ...(selection !== "all" ? { selection } : {}) } as ViewKind)}
          />
        );
      case "settings":
        return <SettingsPage />;
      case "deleted":
        return <DeletedPage />;
    }
  })();

  return (
    <>
      <InkeepConsoleShell
        boards={tp.boards}
        view={tp.view}
        boardsLoading={tp.boardsLoading}
        boardsError={tp.boardsError}
        onNavigate={(view) => {
          if (view.kind === "bookmarks") setBookmarksView({ kind: "bookmarks" });
          tp.setView(view);
        }}
        onCreateBoard={() => tp.setCreateBoardOpen(true)}
        title={header.config.title}
        subtitle={header.config.subtitle}
        actionLabel={header.config.actionLabel}
        onAction={header.config.onAction}
      >
        {body}
      </InkeepConsoleShell>
      <CreateBoardDialog />
    </>
  );
}
