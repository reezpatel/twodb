import { Sidebar as BlocksSidebar } from "@twodb/blocks";
import { FileText, Plus, Shapes } from "lucide-react";
import type { Board, BoardGroup } from "../../../shared/model.js";
import { useResizableWidth } from "../../lib/useResizableWidth";
import { BoardList } from "./BoardList";
import { useCollapsedGroups } from "../hooks/useCollapsedGroups";
import { useSpaceName } from "../hooks/useSpaceName";
import type { Space } from "../../lib/layer-client";
import type { SidebarTab } from "../hooks/useShell";

const TABS: Array<{ id: SidebarTab; label: string; title: string; icon: typeof Shapes }> = [
  { id: "diagram", label: "Diagrams", title: "Diagram boards", icon: Shapes },
  { id: "doc", label: "Docs", title: "Markdown boards", icon: FileText },
];

export interface SidebarProps {
  tab: SidebarTab;
  onTabChange(t: SidebarTab): void;
  boards: Board[] | null;
  groups: BoardGroup[];
  spaces: Space[];
  counts: { diagram: number; doc: number };
  activeBoardId: string | null;
  onOpen(b: Board): void;
  onNew(): void;
  onRename(b: Board, name: string): Promise<void> | void;
  onDelete(b: Board): Promise<void> | void;
}

/** Left sidebar, same chrome as Artisan's: title row, icon tab strip, list, footer. */
export function Sidebar(props: SidebarProps) {
  const { width, setWidth } = useResizableWidth("layer.sidebar.left", 256, 180, 480);
  const active = TABS.find((t) => t.id === props.tab)!;
  const { collapsed, toggle } = useCollapsedGroups();
  const spaceName = useSpaceName(props.spaces);

  return (
    <BlocksSidebar
      title={active.title}
      actions={[{ label: `New ${props.tab === "doc" ? "doc" : "diagram"} board`, icon: <Plus />, onClick: props.onNew }]}
      tabs={TABS.map((t) => ({ value: t.id, label: t.label, title: t.title, icon: <t.icon className="size-4" strokeWidth={1.5} /> }))}
      activeTab={props.tab}
      onTabChange={(tab) => props.onTabChange(tab as SidebarTab)}
      width={width}
      onWidthChange={setWidth}
      minWidth={180}
      maxWidth={480}
      footer={
        <div className="flex items-center justify-between px-2.5 text-[11px] text-muted-foreground/60">
          <span>Layer</span>
          <span>
            {props.counts.diagram} diagram{props.counts.diagram === 1 ? "" : "s"} · {props.counts.doc} doc{props.counts.doc === 1 ? "" : "s"}
          </span>
        </div>
      }
    >
      <BoardList
        tab={props.tab}
        boards={props.boards}
        groups={props.groups}
        spaceName={spaceName}
        collapsed={collapsed}
        onToggleSection={toggle}
        activeBoardId={props.activeBoardId}
        onOpen={props.onOpen}
        onRename={props.onRename}
        onDelete={props.onDelete}
        onNew={props.onNew}
      />
    </BlocksSidebar>
  );
}
