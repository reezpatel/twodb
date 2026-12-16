import { createElement, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { KanbanSquare, Settings } from "lucide-react";
import type { SidebarItem, SidebarSectionData } from "@twodb/blocks";
import { useBoards, useSpaces } from "../../lib/queries";

/** Spaces contain boards; a board has only ticket and settings destinations. */
export function useShellNav() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { data: boards = [] } = useBoards();
  const { data: spaces = [] } = useSpaces();
  const item = (id: string, label: string, icon: Parameters<typeof createElement>[0], extra?: Partial<SidebarItem>): SidebarItem => ({
    id,
    label,
    icon: createElement(icon),
    ...extra,
  });
  const sections = useMemo<SidebarSectionData[]>(
    () =>
      spaces.flatMap((space) => {
        const inSpace = boards.filter((b) => b.spaceId === space.id);
        if (!inSpace.length) return [];
        return [
          {
            id: space.id,
            label: space.name,
            items: inSpace.map((board) => {
              const base = `/b/${board.prefix}`;
              const children = [item(`${base}/settings`, "Settings", Settings)];
              return item(base, board.name, KanbanSquare, {
                children,
                expanded: pathname.startsWith(`${base}/`) || undefined,
              });
            }),
          },
        ];
      }),
    [spaces, boards, pathname],
  );
  const ids = sections.flatMap((section) => (section.items ?? []).flatMap((i) => [i.id, ...(i.children?.map((c) => c.id) ?? [])]));
  const activeId = ["/", ...ids]
    .filter((id) => (id === "/" ? pathname === "/" : pathname === id || pathname.startsWith(`${id}/`)))
    .sort((a, b) => b.length - a.length)[0];
  return { sections, activeId, onSelect: (id: string) => nav(id) };
}
