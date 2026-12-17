import { Link, NavLink, Outlet, useParams } from "react-router";
import { Settings } from "lucide-react";
import { EmptyState, IconButton } from "@twodb/blocks";
import { BoardProvider } from "../../lib/board-context";
import { useConfig, useBoard } from "../../lib/queries";
import { Spinner } from "../../components/Visuals";

/** Loads board configuration once for ticket pickers, views and settings. */
export function BoardLayout() {
  const { prefix = "" } = useParams();
  const { data: board, isLoading, error } = useBoard(prefix);
  const { data: config } = useConfig(prefix);
  if (isLoading || (!board && !error)) return <Spinner />;
  if (error || !board) return <EmptyState className="px-6 py-16" title="Board not found" description={`There is no board “${prefix}” in this workspace.`} />;
  if (!config) return <Spinner />;
  return (
    <BoardProvider board={board} config={config}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-4 border-b border-outline px-5">
          <Link to={`/b/${board.prefix}`} className="flex items-center gap-2 py-2.5">
            <span className="rounded-sm bg-paper-grid px-1.5 py-0.5 font-mono text-xs">{board.prefix}</span>
            <span className="text-[15px] font-semibold">{board.name}</span>
            {board.archivedAt ? <span className="rounded-full bg-warning/20 px-2 py-0.5 text-xs text-warning">Archived</span> : null}
          </Link>
          <NavLink to={`/b/${board.prefix}/settings`} className="ml-auto text-ink-muted hover:text-ink">
            <IconButton label={board.mode === "todo" ? "Simplified board settings" : "Board settings"} variant="ghost">
              <Settings />
            </IconButton>
          </NavLink>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Outlet />
        </div>
      </div>
    </BoardProvider>
  );
}
