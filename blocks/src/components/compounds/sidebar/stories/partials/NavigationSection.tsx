import { Cpu, LayoutDashboard, Plus, Server } from "lucide-react";
import { SidebarSection, type SidebarItem } from "../../index";
import type { ShowcaseSectionProps } from "./types";

const runners: SidebarItem[] = [
  { id: "runners", label: "All runners", icon: <Server /> },
  { id: "runners:atlas", label: "Atlas", icon: <Cpu />, trailing: <span className="size-1.5 rounded-full bg-success" aria-label="Online" /> },
  { id: "runners:divine", label: "Divine", icon: <Cpu />, badge: 4 },
  { id: "runners:local", label: "Local runner", icon: <Cpu />, trailing: <span className="size-1.5 rounded-full bg-ink-muted/40" aria-label="Offline" /> },
];

/** Dispatch / Toolkit / Fincal-style route navigation. */
export function NavigationSection({ activeId, onSelect, query, noop }: ShowcaseSectionProps) {
  const items = runners.filter((item) => String(item.label).toLowerCase().includes(query));
  return (
    <>
      <SidebarSection label="Overview" items={[{ id: "overview", label: "Overview", icon: <LayoutDashboard /> }]} activeId={activeId} onSelectItem={onSelect} />
      <SidebarSection
        label="Runners"
        badge={items.length}
        actions={[{ label: "Add runner", icon: <Plus />, onClick: noop }]}
        items={items}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching runners"
      />
    </>
  );
}
