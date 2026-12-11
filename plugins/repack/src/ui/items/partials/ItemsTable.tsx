import { Checkbox, DataTable, TableCard, DataCell, DataRow, cn, CodeChip } from "@twodb/blocks";
import { Star } from "lucide-react";
import type { Item } from "../../lib/types";
import { PlacePath } from "../../ui/PlacePath";
import { formatQty } from "../../lib/format";

export interface ItemsTableProps {
  items: Item[];
  selected?: Set<string>;
  onOpen: (item: Item) => void;
  onSelect?: (id: string) => void;
  showPlace?: boolean;
}

/** Items list view — same table styling as the Dispatch dashboards. */
export function ItemsTable({ items, selected, onOpen, onSelect, showPlace = true }: ItemsTableProps) {
  return (
    <TableCard>
      <DataTable
        minWidth={showPlace ? "roomy" : "sm"}
        columns={[...(onSelect ? [""] : []), "Item", ...(showPlace ? [{ label: "Place", mobile: false }] : []), { label: "Code", mobile: false }, "Quantity"]}
      >
        {items.map((it) => {
          const on = !!selected?.has(it.id);
          return (
            <DataRow key={it.id} onClick={() => onOpen(it)} className={cn(on && "bg-stone/70")}>
              {onSelect && (
                <DataCell className="w-10">
                  <Checkbox
                    checked={on}
                    aria-label={on ? "Deselect" : "Select"}
                    onCheckedChange={() => onSelect?.(it.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-full"
                  />
                </DataCell>
              )}
              <DataCell className="max-w-72">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium text-ink">{it.name}</span>
                  {it.favorite && <Star className="size-3 shrink-0 text-amber-500" fill="currentColor" />}
                  {it.low && <span className="shrink-0 rounded-[6px] bg-destructive/10 px-1.5 text-[10px] font-semibold text-destructive">LOW</span>}
                </div>
              </DataCell>
              {showPlace && (
                <DataCell hideOnMobile className="max-w-64">
                  <PlacePath path={it.locationPath} compact />
                </DataCell>
              )}
              <DataCell hideOnMobile>
                <CodeChip code={it.codeDisplay} tone="muted" />
              </DataCell>
              <DataCell>
                <span className={cn("font-semibold tabular-nums", it.low && "text-destructive")}>{formatQty(it.quantity)}</span>{" "}
                <span className="text-[10px] tracking-wider text-ink-muted uppercase">{it.unit}</span>
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>
    </TableCard>
  );
}
