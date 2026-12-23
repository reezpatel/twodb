import { Button, DataTable, IconButton, Input, TableCard, TableEmpty, DataCell } from "@twodb/blocks";
import { ChevronsDownUp, ChevronsUpDown, MapPinOff, Plus, Search, Waypoints } from "lucide-react";
import { Link } from "../lib/router";
import { Page, PageHeader, Spinner } from "../ui/Page";
import { usePlacesPage } from "./hooks/usePlacesPage";
import { PlaceTreeRow } from "./partials/PlaceTreeRow";

export function PlacesPage() {
  const h = usePlacesPage();
  return (
    <Page>
      <PageHeader title="Places" />

      {h.loading ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-ink-muted" />
              <Input
                size="compact"
                value={h.q}
                onChange={(e) => h.setQ(e.target.value)}
                placeholder={`Filter ${h.total} places…`}
                className="border-ink/20 bg-transparent pr-3 pl-8"
              />
            </div>
            <IconButton label="Expand all" variant="outline" size="lg" className="size-8 border-ink/20 bg-transparent" onClick={h.expandAll}>
              <ChevronsUpDown className="size-3.5" />
            </IconButton>
            <IconButton label="Collapse all" variant="outline" size="lg" className="size-8 border-ink/20 bg-transparent" onClick={h.collapseAll}>
              <ChevronsDownUp className="size-3.5" />
            </IconButton>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="control" size="compact" onClick={h.putAway}>
                <Waypoints className="size-3.5" /> Put away
              </Button>
              <Button asChild size="compact">
                <Link to="/places/new">
                  <Plus className="size-3.5" /> Add place
                </Link>
              </Button>
            </div>
          </div>

          <TableCard>
            {h.total === 0 ? (
              <TableEmpty>No places yet. Start big (“Workshop”), then add what's inside (“Shelf A” → “SMD box 1”).</TableEmpty>
            ) : h.searching && h.visible.length === 0 ? (
              <TableEmpty>No places match.</TableEmpty>
            ) : (
              <DataTable minWidth="cozy" columns={["Place", { label: "Type", mobile: false }, { label: "Code", mobile: false }, "Items", ""]}>
                {h.visible.map((p) => (
                  <PlaceTreeRow key={p.id} place={p} collapsed={h.collapsed.has(p.id)} onToggle={() => h.toggle(p.id)} flat={h.searching} />
                ))}
                {h.unplacedCount > 0 && !h.searching && (
                  <tr className="text-[12px]">
                    <DataCell className="h-11" hideOnMobile={false}>
                      <Link to="/items?unplaced=1" className="inline-flex items-center gap-2 text-ink-muted hover:text-ink">
                        <MapPinOff className="size-3.5" /> {h.unplacedCount} unplaced item{h.unplacedCount === 1 ? "" : "s"}: give them a home
                      </Link>
                    </DataCell>
                    <DataCell className="h-11">{null}</DataCell>
                    <DataCell className="h-11">{null}</DataCell>
                    <DataCell className="h-11">{null}</DataCell>
                    <DataCell className="h-11">{null}</DataCell>
                  </tr>
                )}
              </DataTable>
            )}
          </TableCard>
        </div>
      )}
    </Page>
  );
}
