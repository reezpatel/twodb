import { createElement, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { CalendarDays, HeartPulse, KanbanSquare, ListChecks, Settings } from "lucide-react";
import type { SidebarItem, SidebarSectionData } from "@twodb/blocks";
import { useBoards, useSmartTickets, useSpaces } from "../../lib/queries";
import { useSelectedSpaceIds } from "../../lib/use-selected-spaces";

/** Spaces contain boards; a board has only ticket and settings destinations. */
export function useShellNav() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const spaceIds = useSelectedSpaceIds();
  const { data: boards = [] } = useBoards(spaceIds?.join(","));
  const { data: smart } = useSmartTickets("today", spaceIds);
  const { data: spaces = [] } = useSpaces();
  const item = (id: string, label: string, icon: Parameters<typeof createElement>[0], extra?: Partial<SidebarItem>): SidebarItem => ({
    id,
    label,
    icon: createElement(icon),
    ...extra,
  });
  const sections = useMemo<SidebarSectionData[]>(
    () => [
      {
        id: "smart-lists",
        label: "Smart lists",
        items: [
          item("/smart/today", "Today", ListChecks, { badge: smart?.counts.today ?? 0 }),
          item("/smart/tomorrow", "Tomorrow", ListChecks, { badge: smart?.counts.tomorrow ?? 0 }),
          item("/smart/week", "This week", ListChecks, { badge: smart?.counts.week ?? 0 }),
          item("/smart/month", "This month", ListChecks, { badge: smart?.counts.month ?? 0 }),
          item("/smart/all", "All open", ListChecks, { badge: smart?.counts.all ?? 0 }),
          item("/smart/completed", "Completed", ListChecks, { badge: smart?.counts.completed ?? 0 }),
          item("/calendar", "Calendar", CalendarDays),
          item("/habits", "Habits", HeartPulse),
        ],
      },
      ...spaces.flatMap((space) => {
        const inSpace = boards.filter((b) => b.spaceId === space.id);
        if (!inSpace.length) return [];
        return [
          {
            id: space.id,
            label: space.name,
            items: inSpace.map((board) => {
              const base = `/b/${board.prefix}`;
              const children = board.mode === "task" ? [item(`${base}/settings`, "Settings", Settings)] : [];
              return item(base, board.name, KanbanSquare, {
                children,
                expanded: pathname.startsWith(`${base}/`) || undefined,
              });
            }),
          },
        ];
      }),
    ],
    [spaces, boards, pathname, smart],
  );
  const ids = sections.flatMap((section) => (section.items ?? []).flatMap((i) => [i.id, ...(i.children?.map((c) => c.id) ?? [])]));
  const activeId = ["/", ...ids]
    .filter((id) => (id === "/" ? pathname === "/" : pathname === id || pathname.startsWith(`${id}/`)))
    .sort((a, b) => b.length - a.length)[0];
  return { sections, activeId, onSelect: (id: string) => nav(id) };
}
