import { ChevronRight, Plus } from "lucide-react";
import { IconButton, cn } from "@twodb/blocks";
import type { RowGroup } from "../lib/view-utils.js";
import { OptionPill } from "../fields/OptionPill.js";

export function GroupHeader({ group, collapsed, onToggle, onAdd }: { group: RowGroup; collapsed: boolean; onToggle: () => void; onAdd?: () => void }) {
  return (
    <div className="group/gh flex h-9 items-center gap-1.5 px-1">
      <IconButton size="sm" label={collapsed ? "Expand group" : "Collapse group"} onClick={onToggle}>
        <ChevronRight size={14} className={cn("transition-transform", !collapsed && "rotate-90")} />
      </IconButton>
      {group.option ? <OptionPill option={group.option} /> : <span className="text-[13.5px] font-medium">{group.label}</span>}
      <span className="text-[12.5px] text-ink-muted">{group.rows.length}</span>
      {onAdd ? (
        <IconButton size="sm" label="Add to group" onClick={onAdd} className="opacity-0 group-hover/gh:opacity-100">
          <Plus size={14} />
        </IconButton>
      ) : null}
    </div>
  );
}
