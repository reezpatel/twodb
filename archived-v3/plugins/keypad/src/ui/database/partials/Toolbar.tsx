import { useRef, useState } from "react";
import { ArrowUpDown, Filter, Layers, ListFilter, Plus, Search, Settings2, SlidersHorizontal, X } from "lucide-react";
import { Button, IconButton, Input, PopoverMenu } from "@twodb/blocks";
import type { DatabaseViewModel } from "../hooks/useDatabaseView.js";
import { countFilters } from "../lib/view-utils.js";
import { FilterPopover } from "./FilterPopover.js";
import { SortPopover } from "./SortPopover.js";
import { GroupPopover } from "./GroupPopover.js";
import { PropertiesPopover } from "./PropertiesPopover.js";
import { ViewSettings } from "./ViewSettings.js";

type Pane = "filter" | "sort" | "group" | "props" | "settings" | null;

/** Right side of the database header: search, filter, sort, group, properties, view settings, New. */
export function Toolbar({ m, compact }: { m: DatabaseViewModel; compact?: boolean }) {
  const [pane, setPane] = useState<Pane>(null);
  const [searching, setSearching] = useState(!!m.search);
  const searchRef = useRef<HTMLInputElement>(null);
  const view = m.view;
  if (!view) return null;
  const nFilters = countFilters(view.config.filter);
  const nSorts = view.config.sorts?.length ?? 0;
  const open = (p: Pane) => (o: boolean) => setPane(o ? p : null);
  const groupable = view.type !== "gallery" && view.type !== "calendar";

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {searching ? (
        <div className="flex h-7 items-center gap-1 rounded-md bg-ink/[0.05] px-2">
          <Search size={13} className="text-ink-muted" />
          <Input
            ref={searchRef}
            size="xs"
            appearance="bare"
            span="md"
            autoFocus
            value={m.search}
            onChange={(e) => m.setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (m.setSearch(""), setSearching(false))}
            placeholder="Search…"
          />
          <IconButton size="sm" label="Close search" onClick={() => (m.setSearch(""), setSearching(false))}>
            <X size={13} />
          </IconButton>
        </div>
      ) : (
        <IconButton label="Search" onClick={() => setSearching(true)}>
          <Search size={15} />
        </IconButton>
      )}

      <PopoverMenu
        open={pane === "filter"}
        onOpenChange={open("filter")}
        align="end"
        trigger={
          <Button type="button" variant={nFilters ? "accent" : "quiet"} size="xs" className="h-7 gap-1 rounded-md px-1.5 text-[13px]" title="Filter">
            {nFilters ? <ListFilter size={15} /> : <Filter size={15} />}
            {nFilters && !compact ? <span>{nFilters}</span> : null}
          </Button>
        }
      >
        <FilterPopover fields={m.fields} filter={view.config.filter} onSave={(filter) => void m.updateConfig({ filter })} />
      </PopoverMenu>

      <PopoverMenu
        open={pane === "sort"}
        onOpenChange={open("sort")}
        align="end"
        trigger={
          <Button type="button" variant={nSorts ? "accent" : "quiet"} size="xs" className="h-7 gap-1 rounded-md px-1.5 text-[13px]" title="Sort">
            <ArrowUpDown size={15} />
            {nSorts && !compact ? <span>{nSorts}</span> : null}
          </Button>
        }
      >
        <SortPopover fields={m.fields} sorts={view.config.sorts ?? []} onSave={(sorts) => void m.updateConfig({ sorts })} />
      </PopoverMenu>

      {groupable ? (
        <PopoverMenu
          open={pane === "group"}
          onOpenChange={open("group")}
          align="end"
          trigger={
            <IconButton label="Group" variant={view.config.groupBy ? "accent" : "ghost"}>
              <Layers size={15} />
            </IconButton>
          }
        >
          <GroupPopover
            fields={m.fields}
            groupBy={view.config.groupBy}
            required={view.type === "kanban"}
            onSave={(groupBy) => void m.updateConfig({ groupBy })}
          />
        </PopoverMenu>
      ) : null}

      <PopoverMenu
        open={pane === "props"}
        onOpenChange={open("props")}
        align="end"
        trigger={
          <IconButton label="Properties">
            <SlidersHorizontal size={15} />
          </IconButton>
        }
      >
        <PropertiesPopover m={m} />
      </PopoverMenu>

      <PopoverMenu
        open={pane === "settings"}
        onOpenChange={open("settings")}
        align="end"
        trigger={
          <IconButton label="View settings">
            <Settings2 size={15} />
          </IconButton>
        }
      >
        <ViewSettings m={m} onClose={() => setPane(null)} />
      </PopoverMenu>

      <Button type="button" size="sm" className="ml-1" onClick={() => void m.addRow({}, { open: view.type !== "table" })}>
        <Plus size={14} strokeWidth={2.5} /> New
      </Button>
    </div>
  );
}
