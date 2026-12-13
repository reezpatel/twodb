import { createElement, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { FolderKanban, Inbox, UserCheck, ListChecks, Layers, Milestone, FileText, LayoutDashboard, Settings } from "lucide-react";
import type { SidebarItem, SidebarSectionData } from "@twodb/blocks";
import { useNotifications, useProjects, useSpaces } from "../../lib/queries";

/** Holding hook for the shell: nav tree (spaces -> projects -> sections) + routing. Item ids are route paths. */
export function useShellNav() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { data: projects = [] } = useProjects();
  const { data: spaces = [] } = useSpaces();
  const { data: notes } = useNotifications();

  const item = (id: string, label: string, icon: Parameters<typeof createElement>[0], extra?: Partial<SidebarItem>): SidebarItem => ({
    id,
    label,
    icon: createElement(icon),
    ...extra,
  });
  const sections = useMemo<SidebarSectionData[]>(() => {
    const out: SidebarSectionData[] = [
      {
        id: "workspace",
        label: "Workspace",
        items: [
          item("/", "Projects", FolderKanban),
          item("/my", "My work", UserCheck),
          item("/inbox", "Inbox", Inbox, { badge: notes?.unreadCount || undefined }),
        ],
      },
    ];
    for (const space of spaces) {
      const inSpace = projects.filter((p) => p.spaceId === space.id);
      if (!inSpace.length) continue;
      out.push({
        id: space.id,
        label: space.name,
        items: inSpace.map((p) => {
          const id = `/p/${p.key}`;
          const children = [
            item(`${id}/tickets`, "Tickets", ListChecks),
            item(`${id}/epics`, "Epics", Layers),
            item(`${id}/milestones`, "Milestones", Milestone),
            item(`${id}/docs`, "Docs", FileText),
            item(`${id}/dashboards`, "Dashboards", LayoutDashboard),
            item(`${id}/settings`, "Settings", Settings),
          ];
          const childActive = children.some((child) => pathname === child.id || pathname.startsWith(`${child.id}/`));
          return item(id, p.name, FolderKanban, { children, expanded: childActive || undefined });
        }),
      });
    }
    return out;
  }, [spaces, projects, notes?.unreadCount, pathname]);

  // Longest nav id that prefixes the current path wins.
  const ids = sections.flatMap((section) => (section.items ?? []).flatMap((i) => [i.id, ...(i.children?.map((c) => c.id) ?? [])]));
  const activeId = ids
    .filter((id) => (id === "/" ? pathname === "/" : pathname === id || pathname.startsWith(id + "/")))
    .sort((a, b) => b.length - a.length)[0];
  return { sections, activeId, onSelect: (id: string) => nav(id) };
}
