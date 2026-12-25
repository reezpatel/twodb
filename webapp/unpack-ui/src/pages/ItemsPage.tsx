import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Button, EmptyState, Page, PageHeader, Stack } from "@twodb/blocks";
import { ArrowDownUp, PackageOpen, Plus, SearchX, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { DEFAULT_FILTERS, filterItems } from "../domain.ts";
import { useAllPhotos, useItemPage, useLocations, useOnline, useRefresh } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import { FilterBar, SearchBox, type FilterValues } from "../parts/Filters.tsx";
import { ItemRowCard } from "../parts/ItemCard.tsx";
import { NewItemDialog } from "../parts/ItemForm.tsx";
import { Problem } from "../parts/Status.tsx";
import type { ItemRow, ItemSort } from "../types.ts";

const PAGE = 60;
const sorts: ItemSort[] = ["name", "edited", "quantity"];

export function readFilters(params: URLSearchParams) {
  const sort = params.get("sort");
  return {
    text: params.get("q") ?? "",
    location: params.get("location") ?? "",
    subtree: params.get("subtree") !== "0",
    unlocated: params.get("unlocated") === "1",
    sort: sorts.includes(sort as ItemSort) ? sort as ItemSort : "name" as ItemSort,
  };
}

export function ItemsPage({ locationId, direct = false, onAdd }: { locationId?: string; direct?: boolean; onAdd?: () => void }) {
  const { data } = useUnpack();
  const items = useItemPage(false);
  const locations = useLocations();
  const photos = useAllPhotos();
  const [params, setParams] = useSearchParams();
  const firstPhotos = new Map<string, import("../types.ts").ItemPhotoRow>();
  for (const photo of [...(photos.data ?? [])].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))) if (!firstPhotos.has(photo.item_id)) firstPhotos.set(photo.item_id, photo);
  const effectiveLocation = locationId ?? (params.get("location") ?? "");
  const filters = readFilters(params);
  const [visible, setVisible] = useState(PAGE);
  const [busyId, setBusyId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const { toast } = useToasts();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const online = useOnline();

  const update = (next: Partial<FilterValues>) => {
    const value = { ...filters, ...next };
    const query = new URLSearchParams(params);
    const put = (key: string, text: string) => text ? query.set(key, text) : query.delete(key);
    put("q", value.text);
    put("location", value.location);
    put("subtree", value.subtree ? "" : "0");
    put("unlocated", value.unlocated ? "1" : "");
    put("sort", value.sort === "name" ? "" : value.sort);
    setParams(query, { replace: true });
    setVisible(PAGE);
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches("input, textarea, select, [contenteditable=true]");
      if ((event.key === "/" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const all = items.data?.items ?? [];
  const allLocations = locations.data ?? [];
  const shown = useMemo(() => filterItems(all, allLocations, { ...DEFAULT_FILTERS, ...filters, location: (effectiveLocation || null) as ItemRow["location_id"], subtree: direct ? false : filters.subtree }), [all, allLocations, filters.text, filters.location, filters.subtree, filters.unlocated, filters.sort, effectiveLocation, direct]);
  const filtered = !!filters.text || !!effectiveLocation || filters.unlocated;

  const quantity = async (item: ItemRow, delta: number) => {
    setBusyId(item.id);
    try {
      await data.adjustQuantity(item, delta);
      await refresh();
    } catch (error) {
      toast(messageOf(error), { tone: "error" });
    } finally {
      setBusyId(undefined);
    }
  };

  if (!items.data && items.error) return <Problem error={items.error} retry={() => void items.refetch()} />;
  if (!locations.data && locations.error) return <Problem error={locations.error} retry={() => void locations.refetch()} />;

  return (
    <Page width="wide" padding="lg" className="mx-auto">
      {!locationId ? <PageHeader title="Everything, in its place" description={`${all.length} active ${all.length === 1 ? "item" : "items"} across your workspace`} actions={<Button onClick={() => setAdding(true)}><Plus /> Add item</Button>} /> : null}
      <Stack gap="md">
        {!online ? <Alert tone="warning" icon title="You appear to be offline">This web app needs a connection. Your text stays here; no edit is marked as saved until the server accepts it.</Alert> : null}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <SearchBox inputRef={search} value={filters.text} onChange={(text) => update({ text })} />
          <FilterBar value={filters} locations={allLocations} onChange={update} showLocation={!locationId} />
        </div>
        {effectiveLocation && !direct ? (
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <SlidersHorizontal className="size-3.5" />
            <span>{filters.subtree ? "Including items in all nested locations" : "Only items directly in this location"}</span>
            <Button size="xs" variant="link" onClick={() => update({ subtree: !filters.subtree })}>{filters.subtree ? "Direct only" : "Include subtree"}</Button>
          </div>
        ) : null}
        {shown.length ? (
          <>
            <div className="flex items-center justify-between text-xs text-ink-muted"><span>{shown.length} {shown.length === 1 ? "item" : "items"}{filtered ? " found" : ""}</span>{filtered ? <Button size="xs" variant="link" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear filters</Button> : <span>Press / to search</span>}</div>
            <div className="grid gap-1" role="list" aria-label="Inventory items">
              {shown.slice(0, visible).map((item) => <div role="listitem" key={item.id}><ItemRowCard item={item} photo={firstPhotos.get(item.id)} locations={allLocations} busy={busyId === item.id} onOpen={() => navigate(`/items/${item.id}`)} onQuantity={(delta) => void quantity(item, delta)} /></div>)}
            </div>
            {visible < shown.length ? <Button variant="secondary" className="mx-auto" onClick={() => setVisible((n) => n + PAGE)}>Show {Math.min(PAGE, shown.length - visible)} more <ArrowDownUp /></Button> : null}
          </>
        ) : items.isPending ? <ListSkeleton /> : (
          <EmptyState
            size="fill"
            icon={filtered ? <SearchX /> : <PackageOpen />}
            title={!online ? "Reconnect to see your inventory" : filters.text ? "No items match that search" : effectiveLocation ? "This location is empty" : filters.unlocated ? "Everything has a place" : "Start your inventory"}
            description={filters.text ? "Try another name, description, note or exact barcode/QR value." : effectiveLocation ? "Add an item here or move an existing item into this location." : "Add one thing you own. A name is enough to begin."}
            action={filtered ? <Button variant="secondary" onClick={() => setParams(new URLSearchParams())}>Clear filters</Button> : <Button onClick={() => onAdd ? onAdd() : setAdding(true)}><Plus /> Add your first item</Button>}
          />
        )}
      </Stack>
      {adding ? <NewItemDialog onClose={() => setAdding(false)} /> : null}
    </Page>
  );
}

function ListSkeleton() {
  return <div className="grid gap-2" aria-label="Loading items">{[0, 1, 2, 3, 4].map((n) => <div key={n} className="flex h-20 animate-pulse items-center gap-4 px-3"><div className="size-14 rounded-lg bg-elevation-3" /><div className="grid flex-1 gap-2"><div className="h-3 w-1/3 rounded bg-elevation-3" /><div className="h-3 w-1/4 rounded bg-elevation-3" /></div></div>)}</div>;
}
