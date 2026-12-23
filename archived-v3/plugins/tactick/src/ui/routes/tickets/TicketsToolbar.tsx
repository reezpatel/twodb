import { useEffect, useState } from "react";
import { GanttChart, KanbanSquare, List, Plus, Search } from "lucide-react";
import { Button, Checkbox, Input, SegmentedControl, Select } from "@twodb/blocks";
import { FilterBar } from "./FilterBar";
import type { TicketsPageState } from "./useTicketsPage";
import type { GroupBy, Layout } from "../../lib/types";

const LAYOUTS: { id: Layout; label: string; icon: typeof List }[] = [
  { id: "table", label: "List", icon: List },
  { id: "board", label: "Kanban", icon: KanbanSquare },
  { id: "timeline", label: "Timeline", icon: GanttChart },
];
const GROUPS: { id: GroupBy | ""; label: string }[] = [
  { id: "", label: "No grouping" },
  { id: "status", label: "Status" },
  { id: "assignee", label: "Assignee" },
  { id: "priority", label: "Priority" },
  { id: "type", label: "Type" },
];
const SORTS = [
  ["position", "Manual"],
  ["createdAt", "Created"],
  ["updatedAt", "Updated"],
  ["dueDate", "Due date"],
  ["priority", "Priority"],
  ["title", "Title"],
] as const;
interface Props {
  state: TicketsPageState;
  total: number | undefined;
  update: (c: Record<string, string | null>) => void;
  clear: () => void;
  onNew: () => void;
  getParam: (k: string) => string | null;
}

export function TicketsToolbar({ state, total, update, clear, onNew, getParam }: Props) {
  const [q, setQ] = useState(state.filters.q ?? "");
  useEffect(() => setQ(state.filters.q ?? ""), [state.filters.q]);
  const set = (k: string, v: string | null) => update({ [k]: v });
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-outline px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          size="md"
          value={state.layout}
          onChange={(id) => update({ layout: id === "table" ? null : id, group: null })}
          options={LAYOUTS.map(({ id, label, icon: I }) => ({ value: id, label, icon: <I className="size-4" /> }))}
        />
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: q.trim() || null });
          }}
        >
          <Search className="absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-ink-muted" />
          <Input
            size="sm"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => update({ q: q.trim() || null })}
            placeholder="Search title or identifier"
            className="w-56 pl-8"
            aria-label="Search tickets"
          />
        </form>
        <span className="text-xs text-ink-muted">{total ?? 0} tickets</span>
        <span className="ml-auto" />
        {state.layout === "table" ? (
          <Select
            size="sm"
            span="sm"
            value={state.group ?? ""}
            onValueChange={(v) => set("group", v || "none")}
            options={GROUPS.map((g) => ({ value: g.id, label: `Group: ${g.label.replace("No grouping", "None")}` }))}
            aria-label="Group tickets"
          />
        ) : null}
        <Select
          size="sm"
          span="sm"
          value={state.sort}
          onValueChange={(v) => set("sort", v)}
          options={SORTS.map(([id, label]) => ({ value: id, label: `Sort: ${label}` }))}
          aria-label="Sort tickets"
        />
        <Button size="sm" variant="ghost" onClick={() => set("dir", state.dir === "asc" ? "desc" : "asc")} title="Toggle sort direction">
          {state.dir === "asc" ? "↑" : "↓"}
        </Button>
        <Button size="sm" onClick={onNew}>
          <Plus />
          New ticket
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FilterBar get={getParam} set={set} clear={clear} activeCount={state.activeFilterCount} />
        <label className="flex items-center gap-1.5 text-xs text-ink-muted">
          <Checkbox checked={getParam("archived") === "1"} onCheckedChange={(v) => set("archived", v ? "1" : null)} />
          Archived
        </label>
        <label className="flex items-center gap-1.5 text-xs text-ink-muted">
          <Checkbox checked={getParam("subtasks") === "1"} onCheckedChange={(v) => set("subtasks", v ? "1" : null)} />
          Include subtasks
        </label>
      </div>
    </div>
  );
}
