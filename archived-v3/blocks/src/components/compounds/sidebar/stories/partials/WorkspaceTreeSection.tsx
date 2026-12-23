import { Database, FileText, Folder, FolderOpen, Globe, Plus, Star } from "lucide-react";
import { SidebarSection, type SidebarItem } from "../../index";
import type { ShowcaseNames, ShowcaseNameSetter, ShowcaseSectionProps } from "./types";

interface WorkspaceTreeSectionProps extends ShowcaseSectionProps {
  names: ShowcaseNames;
  setNames: ShowcaseNameSetter;
}

/** Keypad / TwoDoo-style spaces, nested records, rename and DnD states. */
export function WorkspaceTreeSection({ activeId, onSelect, query, noop, names, setNames }: WorkspaceTreeSectionProps) {
  const rename = (id: "roadmap" | "launch") => (label: string) => setNames((current) => ({ ...current, [id]: label }));
  const match = (item: SidebarItem) => `${item.label} ${item.description ?? ""}`.toLowerCase().includes(query);
  const projects: SidebarItem[] = [
    { id: "roadmap", label: names.roadmap, icon: <FileText />, onRename: rename("roadmap") },
    {
      id: "launch",
      label: names.launch,
      icon: <FolderOpen />,
      defaultExpanded: true,
      onRename: rename("launch"),
      children: [
        { id: "website", label: "Website", icon: <Globe />, badge: "12" },
        { id: "drop-target", label: "Drop into this page", icon: <FileText />, dropPosition: "inside" },
      ],
    },
  ];
  const visibleProjects = projects.filter((item) => match(item) || item.children?.some(match));
  const visibleFavorites = match({ id: "favorites", label: "Favorites" }) ? [{ id: "favorites", label: "Favorites", icon: <Star />, badge: 2 }] : [];
  return (
    <SidebarSection
      label="Personal space"
      icon={<span className="size-2 rounded-sm bg-ion-deep/70" />}
      collapsible
      actions={[{ label: "New page", icon: <Plus />, onClick: noop }]}
      activeId={activeId}
      onSelectItem={onSelect}
      empty="No matching pages"
    >
      {visibleFavorites.length ? <SidebarSection items={visibleFavorites} activeId={activeId} onSelectItem={onSelect} /> : null}
      {visibleProjects.length || match({ id: "projects", label: "Projects" }) ? (
        <SidebarSection
          items={[
            {
              id: "projects",
              label: "Projects",
              icon: <Folder />,
              defaultExpanded: true,
              children: visibleProjects.length ? visibleProjects : projects,
            },
          ]}
          activeId={activeId}
          onSelectItem={onSelect}
        />
      ) : null}
      {match({ id: "notes", label: "Engineering notes" }) ? (
        <SidebarSection items={[{ id: "notes", label: "Engineering notes", icon: <Database />, badge: 24 }]} activeId={activeId} onSelectItem={onSelect} />
      ) : null}
      {visibleFavorites.length ||
      visibleProjects.length ||
      match({ id: "notes", label: "Engineering notes" }) ||
      match({ id: "projects", label: "Projects" }) ? null : (
        <span className="px-2.5 py-1 text-xs text-ink-muted/65">No matching pages</span>
      )}
    </SidebarSection>
  );
}
