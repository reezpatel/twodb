import { IconButton, DataCell, DataRow, cn, CodeChip } from "@twodb/blocks";
import { ChevronRight, Plus } from "lucide-react";
import { kindOf } from "../../lib/catalog";
import { navigate } from "../../lib/router";
import type { Place } from "../../lib/types";

/** One place as a table row; nesting is shown by indenting the name cell. */
export function PlaceTreeRow({ place, collapsed, onToggle, flat }: { place: Place; collapsed: boolean; onToggle: () => void; flat: boolean }) {
  const kind = kindOf(place.kind);
  const Icon = kind.icon;
  const parentPath =
    flat && place.path.length > 1
      ? place.path
          .slice(0, -1)
          .map((c) => c.name)
          .join(" › ")
      : "";
  return (
    <DataRow onClick={() => navigate(`/places/${place.id}`)}>
      <DataCell>
        <div className="flex items-center gap-1.5" style={{ paddingLeft: flat ? 0 : place.depth * 20 }}>
          <IconButton
            label={collapsed ? "Expand" : "Collapse"}
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className={cn("size-5", (flat || place.childCount === 0) && "invisible")}
          >
            <ChevronRight className={cn("size-3.5 transition", !collapsed && "rotate-90")} />
          </IconButton>
          <Icon className="size-3.5 shrink-0 text-ink-muted" />
          <div className="min-w-0">
            <div className="truncate font-medium text-ink">{place.name}</div>
            {parentPath && <div className="truncate text-[11px] font-light text-ink-muted">{parentPath}</div>}
          </div>
        </div>
      </DataCell>
      <DataCell hideOnMobile className="text-ink-muted">
        {kind.label}
      </DataCell>
      <DataCell hideOnMobile>
        <CodeChip code={place.codeDisplay} tone="muted" />
      </DataCell>
      <DataCell className="tabular-nums text-ink-muted">
        <span title={`${place.itemCount} directly inside`}>{place.totalItemCount > 0 ? place.totalItemCount : "—"}</span>
      </DataCell>
      <DataCell className="w-10 text-right">
        <IconButton
          label="Add a place inside"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/places/new?parent=${place.id}`);
          }}
          className="opacity-0 transition group-hover:opacity-100"
        >
          <Plus className="size-3.5" />
        </IconButton>
      </DataCell>
    </DataRow>
  );
}
