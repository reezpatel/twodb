import { Globe, LayoutGrid, PanelLeftClose, Plus, Settings } from "lucide-react";
import * as React from "react";
import { Button } from "../../design-elements/atoms/button/button";
import { Sidebar } from "../../compounds/sidebar";
import { IconButton } from "../../ui/icon-button/icon-button";
import { PageToolbar } from "../../ui/page-toolbar/page-toolbar";
import { PluginSurface } from "../../appshell/shell/shell";
import { useLargeViewport } from "../../appshell/use-large-viewport";
import { Breadcrumb } from "../../design-elements/atoms/breadcrumb/breadcrumb";
import { cn } from "../../../lib/utils";
import type { InkeepConsoleBoard, InkeepConsoleView } from "./types";

export interface InkeepConsoleSidebarProps {
  boards: InkeepConsoleBoard[];
  /** Product logo for the Inkeep sidebar. */
  logo?: React.ReactNode;
  view: InkeepConsoleView;
  boardsLoading?: boolean;
  boardsError?: string | null;
  onNavigate: (view: InkeepConsoleView) => void;
  onCreateBoard: () => void;
  onCollapse?: () => void;
  mode?: "push" | "overlay";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/** Grouped primary destinations, boards, and a bottom-anchored Settings destination. */
function InkeepConsoleSidebar({
  boards,
  logo,
  view,
  boardsLoading,
  boardsError,
  onNavigate,
  onCreateBoard,
  onCollapse,
  mode,
  open,
  onOpenChange,
  className,
}: InkeepConsoleSidebarProps) {
  const activeId = view.kind === "board" ? `board:${view.boardId}` : view.kind === "deleted" ? "settings" : view.kind;
  const navigate = (next: InkeepConsoleView) => onNavigate(next);
  return (
    <Sidebar
      className={className}
      mode={mode}
      open={open}
      onOpenChange={onOpenChange}
      title="Inkeep"
      logo={logo}
      actions={[
        ...(onCollapse ? [{ id: "collapse", label: "Hide sidebar", icon: <PanelLeftClose />, onClick: onCollapse }] : []),
        { id: "new-board", label: "New board", icon: <Plus />, onClick: onCreateBoard },
      ]}
      activeId={activeId}
      contentClassName="gap-1.5"
      items={[
        { id: "all", icon: <Globe strokeWidth={1.5} />, label: "All pins", onSelect: () => navigate({ kind: "all" }) },
        { id: "bookmarks", icon: <LayoutGrid strokeWidth={1.5} />, label: "Bookmarks", onSelect: () => navigate({ kind: "bookmarks" }) },
      ]}
      sections={[
        {
          id: "boards",
          label: "Boards",
          loading: boardsLoading,
          error: boardsError,
          empty: "No boards yet",
          items: boards.map((board) => ({
            id: `board:${board.id}`,
            icon: <LayoutGrid strokeWidth={1.5} />,
            label: board.name,
            badge: board.pinCount || undefined,
            onSelect: () => navigate({ kind: "board", boardId: board.id }),
          })),
        },
      ]}
      footerItems={[{ id: "settings", icon: <Settings strokeWidth={1.5} />, label: "Settings", onSelect: () => navigate({ kind: "settings" }) }]}
    />
  );
}

export interface InkeepConsoleToolbarProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionIcon?: React.ReactNode;
  actions?: React.ReactNode;
  onOpenSidebar?: () => void;
  titleSize?: "default" | "mobile";
  /** Additional toolbar content when no navigation control is shown. */
  leading?: React.ReactNode;
  className?: string;
}

function InkeepConsoleToolbar({
  title,
  subtitle,
  actionLabel,
  onAction,
  actionIcon = <Plus />,
  actions,
  leading,
  titleSize,
  className,
}: InkeepConsoleToolbarProps) {
  return (
    <PageToolbar
      size="sm"
      bordered={false}
      className={className}
      titleSize={titleSize}
      title={title}
      subtitle={subtitle}
      leading={leading}
      actions={
        actions ??
        (actionLabel && onAction ? (
          <Button size="sm" onClick={onAction}>
            {actionIcon}
            <span className="hidden sm:inline">{actionLabel}</span>
          </Button>
        ) : null)
      }
    />
  );
}

export interface InkeepConsoleShellProps extends InkeepConsoleSidebarProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  toolbarActions?: React.ReactNode;
  /** Additional toolbar content when no navigation control is shown. */
  toolbarLeading?: React.ReactNode;
  /** Add a pin's title to the collection breadcrumb. */
  detailTitle?: string | null;
  /** Match mobile list-item typography without changing desktop. */
  mobile?: boolean;
  children: React.ReactNode;
  className?: string;
}

/** Decode-style docked/sheet navigation with a persisted desktop preference. */
function InkeepConsoleShell({
  title,
  subtitle,
  actionLabel,
  onAction,
  toolbarActions,
  toolbarLeading,
  detailTitle,
  mobile = false,
  children,
  className,
  ...sidebar
}: InkeepConsoleShellProps) {
  const isLarge = useLargeViewport();
  const [dockedOpen, setDockedOpen] = React.useState(() => {
    try {
      return localStorage.getItem("inkeep.nav-open") !== "false";
    } catch {
      return true;
    }
  });
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const open = isLarge ? dockedOpen : sheetOpen;
  const setOpen = (next: boolean) => {
    if (isLarge) {
      setDockedOpen(next);
      try {
        localStorage.setItem("inkeep.nav-open", String(next));
      } catch {
        /* best effort */
      }
    } else setSheetOpen(next);
  };
  const navigate = (next: InkeepConsoleView) => {
    sidebar.onNavigate(next);
    if (!isLarge) setSheetOpen(false);
  };
  const breadcrumbTitle =
    sidebar.view.kind === "board" || sidebar.view.kind === "all" ? (
      <Breadcrumb
        items={[
          { label: "All pins", onClick: () => navigate({ kind: "all" }) },
          ...(sidebar.view.kind === "board" && !(detailTitle && title === "Pin details") ? [{ label: typeof title === "string" ? title : "Board" }] : []),
          ...(detailTitle ? [{ label: detailTitle }] : []),
        ]}
      />
    ) : (
      title
    );
  return (
    <PluginSurface className={cn("relative flex h-full min-h-0", className)}>
      {isLarge || open ? (
        <InkeepConsoleSidebar
          {...sidebar}
          onNavigate={navigate}
          onCollapse={() => setOpen(false)}
          className={cn(!isLarge && "absolute inset-y-0 left-0 z-40 shadow-xl")}
          mode={isLarge ? "push" : "overlay"}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
      <main className="inkeep-scroll flex min-w-0 flex-1 flex-col overflow-y-auto">
        <InkeepConsoleToolbar
          title={breadcrumbTitle}
          titleSize={mobile ? "mobile" : "default"}
          subtitle={sidebar.view.kind === "board" || sidebar.view.kind === "all" ? undefined : subtitle}
          actionLabel={actionLabel === "Add pin" ? undefined : actionLabel}
          onAction={onAction}
          actions={toolbarActions}
          onOpenSidebar={!open ? () => setOpen(true) : undefined}
          leading={
            !open ? (
              <div className="flex items-center gap-1">
                <IconButton label="Show sidebar" size="md" onClick={() => setOpen(true)}>
                  <PanelLeftClose className="rotate-180" />
                </IconButton>
                {toolbarLeading}
              </div>
            ) : (
              toolbarLeading
            )
          }
        />
        {actionLabel === "Add pin" && onAction ? (
          <div className="pointer-events-none absolute right-6 bottom-6 z-30">
            <Button
              variant="primary"
              size="iconLg"
              className="pointer-events-auto rounded-full shadow-lg"
              aria-label="Add pin"
              title="Add pin"
              onClick={onAction}
            >
              <Plus />
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </main>
    </PluginSurface>
  );
}

export { InkeepConsoleShell, InkeepConsoleSidebar, InkeepConsoleToolbar };
