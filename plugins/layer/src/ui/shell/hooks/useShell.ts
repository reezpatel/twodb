import { useCallback, useEffect, useMemo, useState } from "react";
import type { Board, BoardGroup } from "../../../shared/model.js";
import type { Space } from "../../lib/layer-client";
import { useLayer } from "../../lib/layer-context";

export type SidebarTab = "diagram" | "doc";

/** Holding hook for Shell: the board list, the sidebar tab, and board mutations. */
export function useShell(path: string) {
  const { api, router, spaces } = useLayer();
  const navigate = router.navigate;
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [groups, setGroups] = useState<BoardGroup[]>([]);
  const [creating, setCreating] = useState(false);
  const [tab, setTabState] = useState<SidebarTab>(() => (localStorage.getItem("layer.sidebar.tab") === "doc" ? "doc" : "diagram"));
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem("layer.sidebar.open") !== "0");

  const setTab = useCallback((t: SidebarTab) => {
    setTabState(t);
    localStorage.setItem("layer.sidebar.tab", t);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((v) => {
      localStorage.setItem("layer.sidebar.open", v ? "0" : "1");
      return !v;
    });
  }, []);

  // Ctrl/Cmd+B toggles the sidebar (VS Code style), unless typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "b" || e.shiftKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  const refresh = useCallback(() => {
    api
      .listBoards()
      .then((r: { boards: Board[]; groups: BoardGroup[] }) => {
        setBoards(r.boards);
        setGroups(r.groups);
      })
      .catch(() => undefined);
  }, [api]);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15_000); // agents create boards too
    return () => clearInterval(t);
  }, [refresh]);

  const activeBoardId = path.match(/^\/b\/([^/]+)/)?.[1] ?? null;

  // Opening a board of the other kind (deep link) flips the sidebar tab to it.
  useEffect(() => {
    const b = boards?.find((x) => x.id === activeBoardId);
    if (b && b.kind !== tab) setTab(b.kind);
    // eslint-disable-line react-hooks/exhaustive-deps
  }, [activeBoardId, boards]);

  const visible = useMemo(() => boards?.filter((b) => b.kind === tab) ?? null, [boards, tab]);
  const counts = useMemo(
    () => ({ diagram: boards?.filter((b) => b.kind === "diagram").length ?? 0, doc: boards?.filter((b) => b.kind === "doc").length ?? 0 }),
    [boards],
  );

  const openBoard = useCallback((b: Board) => navigate(`/b/${b.id}`), [navigate]);
  const create = useCallback(
    async (input: { name: string; kind: SidebarTab; groupId?: string; groupName?: string; spaceId?: string }) => {
      const b = await api.createBoard(input);
      refresh();
      setCreating(false);
      navigate(`/b/${b.id}`);
    },
    [api, navigate, refresh],
  );
  const rename = useCallback(
    async (b: Board, name: string) => {
      await api.updateBoard(b.id, { name });
      refresh();
    },
    [api, refresh],
  );
  const remove = useCallback(
    async (b: Board) => {
      await api.deleteBoard(b.id);
      if (activeBoardId === b.id) navigate("/");
      refresh();
    },
    [api, activeBoardId, navigate, refresh],
  );

  return {
    boards,
    groups,
    spaces,
    tab,
    setTab,
    visible,
    counts,
    activeBoardId,
    creating,
    setCreating,
    openBoard,
    create,
    rename,
    remove,
    sidebarOpen,
    toggleSidebar,
  };
}

