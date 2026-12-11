import { PluginSurface } from "@twodb/blocks";
import { useEffect, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useHostRoute } from "./lib/host-router";
import { LayerProvider, useLayer } from "./lib/layer-context";
import type { Space } from "./lib/layer-client";
import { BoardPage } from "./board/BoardPage";
import { useShell } from "./shell/hooks/useShell";
import { NewBoardDialog } from "./shell/partials/NewBoardDialog";
import { Sidebar } from "./shell/partials/Sidebar";
import { Welcome } from "./shell/partials/Welcome";

/**
 * App shell inside the console outlet: sidebar (diagram / doc boards) on the left, the open board
 * on the right. `/` welcome · `/b/:id` a board (host-owned routing; `update(context)` re-renders).
 */
export function LayerApp({ host, search }: { host: ConsolePluginContext; search: string }) {
  const router = useHostRoute(host, search);
  const [spaces, setSpaces] = useState<Space[]>([]);
  useEffect(() => {
    // Spaces come from the console itself (same origin, cookie session).
    host.workspaceId &&
      fetch(`/api/spaces?workspaceId=${encodeURIComponent(host.workspaceId)}`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : { spaces: [] }))
        .then((b: { spaces?: Space[] }) => setSpaces(b.spaces ?? []))
        .catch(() => setSpaces([]));
  }, [host.workspaceId]);
  return (
    <LayerProvider host={host} router={router} spaces={spaces}>
      <Shell path={router.path} />
    </LayerProvider>
  );
}

function Shell({ path }: { path: string }) {
  const s = useShell(path);
  const sidebar = { open: s.sidebarOpen, onToggle: s.toggleSidebar };
  const boardId = path.match(/^\/b\/([^/]+)/)?.[1];
  return (
    <PluginSurface className="flex overflow-hidden bg-paper text-ink">
      {s.sidebarOpen && (
        <Sidebar
          tab={s.tab}
          onTabChange={s.setTab}
          boards={s.visible}
          groups={s.groups}
          spaces={s.spaces}
          counts={s.counts}
          activeBoardId={s.activeBoardId}
          onOpen={s.openBoard}
          onNew={() => s.setCreating(true)}
          onRename={s.rename}
          onDelete={s.remove}
        />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {boardId ? <BoardPage boardId={boardId} sidebar={sidebar} /> : <Welcome sidebar={sidebar} onNew={() => s.setCreating(true)} />}
      </div>
      <NewBoardDialog open={s.creating} initialKind={s.tab} groups={s.groups} spaces={s.spaces} onClose={() => s.setCreating(false)} onCreate={s.create} />
    </PluginSurface>
  );
}

export { useLayer };
export type { ReactNode };
