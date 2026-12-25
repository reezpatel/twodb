import { AskDialog, messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, EmptyState, Page, PageHeader, Stack } from "@twodb/blocks";
import { Archive, ArchiveRestore, MapPin, Package, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { filterItems, fold, pathLabel, restoreItemProblem, restoreLocationProblem } from "../domain.ts";
import { useItemPage, useLocations } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import { SearchBox } from "../parts/Filters.tsx";
import { Problem } from "../parts/Status.tsx";
import type { ItemRow, LocationRow } from "../types.ts";

type ArchiveType = "all" | "items" | "locations";

export function ArchivedPage() {
  const [params, setParams] = useSearchParams();
  const type = (["items", "locations"].includes(params.get("type") ?? "") ? params.get("type") : "all") as ArchiveType;
  const text = params.get("q") ?? "";
  const items = useItemPage(true);
  const locations = useLocations();
  const { data } = useUnpack();
  const { toast } = useToasts();
  const navigate = useNavigate();
  const [restoring, setRestoring] = useState<{ kind: "item" | "location"; value: ItemRow | LocationRow }>();
  const allLocations = locations.data ?? [];
  const shownItems = useMemo(() => filterItems(items.data?.items ?? [], allLocations, { text, location: null, subtree: true, unlocated: false, archived: true, sort: "name" }), [items.data, allLocations, text]);
  const shownLocations = useMemo(() => allLocations.filter((l) => l.archived && (!text.trim() || fold(`${l.name} ${l.note}`).includes(fold(text)))).sort((a, b) => fold(a.name).localeCompare(fold(b.name))), [allLocations, text]);
  const empty = (type !== "locations" && shownItems.length > 0) || (type !== "items" && shownLocations.length > 0);
  const update = (next: { q?: string; type?: ArchiveType }) => {
    const query = new URLSearchParams(params);
    const merged = { q: text, type, ...next };
    if (merged.q) query.set("q", merged.q); else query.delete("q");
    if (merged.type === "all") query.delete("type"); else query.set("type", merged.type);
    setParams(query, { replace: true });
  };

  if (!items.data && items.error) return <Problem error={items.error} retry={() => void items.refetch()} />;
  if (!locations.data && locations.error) return <Problem error={locations.error} retry={() => void locations.refetch()} />;

  return (
    <Page width="wide" padding="lg" className="mx-auto max-w-4xl">
      <PageHeader title="Archived" description="Out of the way, not deleted. Restore items and locations when you need them again." />
      <Stack gap="md">
        <SearchBox archived value={text} onChange={(q) => update({ q })} />
        <div role="tablist" aria-label="Archived type" className="flex gap-1 border-b border-outline">
          {(["all", "items", "locations"] as const).map((value) => <button key={value} type="button" role="tab" aria-selected={type === value} onClick={() => update({ type: value })} className={`border-b-2 px-3 py-2 text-sm capitalize outline-none focus-visible:outline-2 focus-visible:outline-ion-deep ${type === value ? "border-ink font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}>{value === "all" ? "All" : value}</button>)}
        </div>
        {empty ? (
          <div className="grid gap-6">
            {type !== "locations" && shownItems.length ? <section><h2 className="mb-2 text-sm font-semibold text-ink">Items <span className="font-normal text-ink-muted">{shownItems.length}</span></h2><div className="grid gap-2">{shownItems.map((item) => {
              const problem = restoreItemProblem(item, allLocations);
              return <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-outline p-3"><button type="button" onClick={() => navigate(`/items/${item.id}`)} className="flex min-w-0 flex-1 items-center gap-3 rounded text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"><Package className="size-5 shrink-0 text-ink-muted" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{item.name}</span><span className="block truncate text-xs text-ink-muted">{item.quantity} {item.unit} · {pathLabel(item.location_id, allLocations)}</span></span></button><Button size="sm" variant="secondary" disabled={!!problem} title={problem ?? undefined} onClick={() => setRestoring({ kind: "item", value: item })}><RotateCcw /> Restore</Button>{problem ? <p className="w-full text-xs text-warning">{problem}</p> : null}</div>;
            })}</div></section> : null}
            {type !== "items" && shownLocations.length ? <section><h2 className="mb-2 text-sm font-semibold text-ink">Locations <span className="font-normal text-ink-muted">{shownLocations.length}</span></h2><div className="grid gap-2">{shownLocations.map((location) => {
              const problem = restoreLocationProblem(location, allLocations);
              return <div key={location.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-outline p-3"><button type="button" onClick={() => navigate(`/locations/${location.id}`)} className="flex min-w-0 flex-1 items-center gap-3 rounded text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"><MapPin className="size-5 shrink-0 text-ink-muted" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{location.name}</span><span className="block truncate text-xs text-ink-muted">{location.kind} · {pathLabel(location.parent_id, allLocations)}</span></span></button><Badge size="sm" icon={<Archive />}>Archived</Badge><Button size="sm" variant="secondary" disabled={!!problem} title={problem ?? undefined} onClick={() => setRestoring({ kind: "location", value: location })}><RotateCcw /> Restore</Button>{problem ? <p className="w-full text-xs text-warning">{problem}</p> : null}</div>;
            })}</div></section> : null}
          </div>
        ) : <EmptyState size="fill" icon={<ArchiveRestore />} title={text ? "No archived results" : "Nothing is archived"} description={text ? "Try another name or note, or switch the type filter." : "Items and locations you archive will stay available here."} action={text ? <Button variant="secondary" onClick={() => update({ q: "" })}>Clear search</Button> : undefined} />}
      </Stack>
      {restoring ? <AskDialog title={`Restore ${restoring.kind}?`} submit="Restore" danger={false} areas={["items", "locations"]} run={async () => {
        try {
          if (restoring.kind === "item") await data.archiveItem(restoring.value as ItemRow, false);
          else await data.archiveLocation(restoring.value as LocationRow, false);
        } catch (error) {
          toast(messageOf(error), { tone: "error" });
          throw error;
        }
      }} done={`${restoring.kind === "item" ? "Item" : "Location"} restored`} onClose={() => setRestoring(undefined)}>It will return to the active inventory. Photos and notes were kept.</AskDialog> : null}
    </Page>
  );
}
