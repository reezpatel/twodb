import { Box, CalendarDays, Cloud, Database, FolderOpen, Globe, Plus, Star } from "lucide-react";
import { SidebarSection, type SidebarItem } from "../../index";
import type { ShowcaseSectionProps } from "./types";

/** Publish / TwoDrive / Inkeep / TwoDoo-style resources and collection counts. */
export function ResourcesSection({ activeId, onSelect, query, noop }: ShowcaseSectionProps) {
  const match = (item: SidebarItem) => `${item.label} ${item.description ?? ""}`.toLowerCase().includes(query);
  const sites = [{ id: "site", label: "TwoDB", description: "twodb.com", icon: <Globe />, variant: "detailed" as const }].filter(match);
  const storage: SidebarItem[] = [
    {
      id: "assets",
      label: "Public assets",
      icon: <FolderOpen />,
      trailing: (
        <>
          <Star className="size-3 fill-warning text-warning" aria-label="Default" />
          <span className="ml-1 text-[10px] text-ink-muted">2.4 GB</span>
        </>
      ),
    },
    { id: "backups", label: "Backups", icon: <Cloud />, trailing: <span className="text-[10px] text-ink-muted">840 MB</span> },
  ];
  const collections = [
    { id: "pins", label: "All pins", icon: <Box />, badge: 18 },
    { id: "tasks", label: "Today", icon: <CalendarDays />, badge: 6 },
  ].filter(match);
  return (
    <>
      <SidebarSection
        label="Sites"
        actions={[{ label: "New site", icon: <Plus />, onClick: noop }]}
        items={sites}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching sites"
      />
      <SidebarSection
        label="Storage"
        icon={<Database />}
        items={storage.filter(match)}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching storage"
      />
      <SidebarSection label="Collections" items={collections} activeId={activeId} onSelectItem={onSelect} empty="No matching collections" />
    </>
  );
}
