import { ChevronDown, Plus, X } from "lucide-react";
import * as React from "react";
import { cn } from "../../lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu/dropdown-menu";
import { IconButton } from "../ui/icon-button/icon-button";
import { Input } from "../design-elements/atoms/input/input";
import { PriorityFlag, TaskCheck, type TaskPriority } from "./task-parts";

/** Right-hand detail panel frame: header (leading + close) and scrolling body. */
function TaskDetailShell({ leading, onClose, children }: { leading?: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  return (
    <div data-slot="task-detail-shell" className="flex h-full w-[26rem] shrink-0 flex-col border-l border-outline bg-paper">
      <div className="flex items-center justify-between px-4 pt-3">
        <span>{leading}</span>
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-2">{children}</div>
    </div>
  );
}

/** Icon + content row for task metadata. */
function TaskMetaRow({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-slot="task-meta-row" className="flex items-center gap-2 text-xs text-ink-muted">
      <span className="grid w-4 shrink-0 place-items-center [&_svg]:size-3">{icon}</span>
      {children}
    </div>
  );
}

const PRIORITIES: TaskPriority[] = ["none", "low", "medium", "high", "urgent"];

/** Dropdown to pick a task priority. */
function PriorityPicker({ value, onChange }: { value: TaskPriority; onChange: (p: TaskPriority) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs outline-none hover:bg-ink/5">
        <PriorityFlag priority={value} />
        <span className={cn("capitalize", value === "none" ? "text-ink-muted" : "font-medium text-ink")}>{value}</span>
        <ChevronDown className="size-2.5 text-ink-muted/60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {PRIORITIES.map((p) => (
          <DropdownMenuItem key={p} className="capitalize" onSelect={() => onChange(p)}>
            <PriorityFlag priority={p} />
            {p}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface ChecklistEntry {
  id: string;
  content: string;
  checked: boolean;
}

export interface ChecklistEditorProps {
  items: ChecklistEntry[];
  onToggle: (id: string, checked: boolean) => void;
  onDelete: (id: string) => void;
  onAdd: (content: string) => void;
}

/** Subtask checklist with inline add. */
function ChecklistEditor({ items, onToggle, onDelete, onAdd }: ChecklistEditorProps) {
  const [draft, setDraft] = React.useState("");
  const done = items.filter((i) => i.checked).length;
  return (
    <div data-slot="checklist-editor" className="mt-4">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-ink-muted/60 uppercase">
        Checklist
        {items.length > 0 ? (
          <span className={cn("font-mono", done === items.length && "text-success")}>
            {done}/{items.length}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col">
        {items.map((item) => (
          <div key={item.id} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-ink/[0.04]">
            <TaskCheck size="sm" label={item.checked ? "Uncheck" : "Check"} checked={item.checked} onClick={() => onToggle(item.id, !item.checked)} />
            <span className={cn("min-w-0 flex-1 text-[13px] text-ink", item.checked && "text-ink-muted line-through")}>{item.content}</span>
            <span className="opacity-0 group-hover:opacity-100">
              <IconButton label="Delete item" variant="danger" size="sm" onClick={() => onDelete(item.id)}>
                <X />
              </IconButton>
            </span>
          </div>
        ))}
        <div className="flex items-center gap-2 px-1 py-1">
          <Plus className="size-3 shrink-0 text-ink-muted/50" />
          <Input
            appearance="bare"
            size="sm"
            value={draft}
            placeholder="Add subtask…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                onAdd(draft.trim());
                setDraft("");
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}

export { TaskDetailShell, TaskMetaRow, PriorityPicker, ChecklistEditor };
