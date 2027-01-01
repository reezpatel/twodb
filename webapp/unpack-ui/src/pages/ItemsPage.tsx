import { useMemo, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, Card, Checkbox, Drawer, Field, Grid, IconButton, Input, Page, Pagination, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, useLargeViewport } from "@twodb/blocks";
import { Grid2X2, List, Minus, MoveRight, Plus, Printer, Search, SlidersHorizontal, X } from "lucide-react";
import { useUnpack } from "../context.tsx";
import { CATEGORIES, categoryOf } from "../catalog.ts";
import { DEFAULT_FILTERS, buildLocationTree, filtersFrom, filterItems, flattenTree, lowStock, millstock, pathLabel, stockUnits, type ItemFilters } from "../domain.ts";
import { EmptyItems, Link, Thumb, useRun } from "../common.tsx";
import { Aside } from "../Shell.tsx";
import { PlacePicker } from "../Places.tsx";
import type { ItemRow } from "../types.ts";

export function ItemsPage() {
  const { rows, query, go, data, refresh } = useUnpack(), { toast } = useToasts();
  const large = useLargeViewport();
  const [view, setView] = useState<"grid" | "table">(() => localStorage.getItem("unpack.view") === "table" ? "table" : "grid");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set()), [move, setMove] = useState(false), [page, setPage] = useState(1);
  const filters = filtersFrom(query);
  const items = useMemo(() => filterItems(rows?.items ?? [], rows?.locations ?? [], filters), [rows, query.toString()]);
  const activeFilters = Object.entries(filters).some(([k, v]) => v !== DEFAULT_FILTERS[k as keyof ItemFilters]);
  const drawerFilterCount =
    (filters.location || filters.unlocated ? 1 : 0) +
    (filters.category ? 1 : 0) +
    (filters.sort !== DEFAULT_FILTERS.sort ? 1 : 0) +
    (filters.low ? 1 : 0) +
    (filters.unlabeled ? 1 : 0) +
    (filters.tag ? 1 : 0) +
    (filters.location && !filters.subtree ? 1 : 0);
  const set = (key: string, value?: string | boolean) => {
    const next = new URLSearchParams(query); const aliases: Record<string, string> = { text: "q", unlocated: "unplaced" }, name = aliases[key] ?? key;
    if (value === undefined || value === "" || value === false || key === "subtree" && value === true || key === "sort" && value === "name") next.delete(name); else next.set(name, value === true ? "1" : String(value));
    if (key === "subtree") value ? next.delete("direct") : next.set("direct", "1");
    go(`/items?${next}`, true); setPage(1);
  };
  const choosePlace = (value: string) => {
    const next = new URLSearchParams(query);
    next.delete("locationId");
    if (value === "__all" || value === "__none") next.delete("location"); else next.set("location", value);
    if (value === "__none") next.set("unplaced", "1"); else next.delete("unplaced");
    go(`/items?${next}`, true); setPage(1);
  };
  const visible = items.slice((page - 1) * 60, page * 60);
  const toggle = (id: string) => setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next });
  return <Page width="full" padding="none">
    <div data-slot="items-search-bar" className="flex items-center border-b border-outline bg-paper">
      <div className="min-w-0 flex-1">
        <Input
          size="lg"
          value={filters.text}
          onChange={(e) => set("text", e.target.value)}
          startIcon={<Search />}
          endIcon={filters.text ? <IconButton label="Clear search" size="sm" variant="ghost" onClick={() => set("text", "")}><X /></IconButton> : undefined}
          placeholder="Search names, specs, tags, MPN or codes…"
          aria-label="Search items"
          appearance="bare"
          className={filters.text ? "h-11 rounded-none" : "h-11 rounded-none pe-3"}
        />
      </div>
      <Button
        variant={filtersOpen || drawerFilterCount > 0 ? "selected" : "ghost"}
        size="iconLg"
        className="relative h-11 w-11 shrink-0 rounded-none border-l border-outline"
        aria-label="Filters"
        aria-expanded={filtersOpen}
        data-active-filters={drawerFilterCount}
        onClick={() => setFiltersOpen((open) => !open)}
      >
        <SlidersHorizontal />
        {drawerFilterCount > 0 ? <span aria-hidden="true" className="typ-micro absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-ink text-paper">{drawerFilterCount}</span> : null}
      </Button>
    </div>
    {!items.length ? <EmptyItems filtered={activeFilters} add={() => go("/items/new")} /> : <div className="mx-auto w-full max-w-6xl p-3 sm:p-4">
      {view === "grid" ? <Grid columns="up-to-6" gap="md">{visible.map((item) => <ItemCard key={item.id} item={item} selected={selected.has(item.id)} select={() => toggle(item.id)} />)}</Grid> : <ItemsTable items={visible} selected={selected} select={toggle} all={() => setSelected(new Set(items.map((i) => i.id)))} />}
      <div className="mt-5"><Pagination page={page} pageSize={60} total={items.length} onPageChange={setPage} /></div>
      {selected.size ? <div className="sticky bottom-4 z-20 mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-outline bg-popover p-3 shadow-xl"><Badge tone="solid">{selected.size} selected</Badge><Button size="compact" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>Select all {items.length}</Button><div className="ml-auto flex gap-2"><Button variant="outline" onClick={() => setMove(true)}><MoveRight /> Move</Button><Link to={`/labels/print?items=${[...selected].join(",")}`}><Button variant="outline"><Printer /> Print</Button></Link><IconButton label="Clear selection" onClick={() => setSelected(new Set())}><X /></IconButton></div></div> : null}
    </div>}
    {move ? <PlacePicker title={`Move ${selected.size} item(s) to…`} allowNone onPick={async (place) => { try { await data.moveItems([...selected], place); await refresh(); setSelected(new Set()); setMove(false); toast("Items moved") } catch (e) { toast(messageOf(e), { tone: "error" }) } }} close={() => setMove(false)} /> : null}
    <Aside>
      <Drawer
        mode={large ? "push" : "overlay"}
        side="right"
        mobileSheet={false}
        autoFocus={false}
        size={320}
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filters"
        footer={activeFilters ? <Button width="full" variant="outline" onClick={() => go("/items")}>Clear filters</Button> : undefined}
      >
        <Stack gap="lg">
          <Field label="Place">
            <Stack gap="xs">
              <Select
                value={filters.location ?? (filters.unlocated ? "__none" : "__all")}
                onValueChange={choosePlace}
                options={[{ value: "__all", label: "All places" }, { value: "__none", label: "Unplaced only" }, ...flattenTree(buildLocationTree((rows?.locations ?? []))).map(({ location, depth }) => ({ value: location.id, label: `${"　".repeat(depth)}${location.name}` }))]}
                searchable
                aria-label="Filter by place"
              />
              {filters.location ? (
                <Button className="w-fit" size="compact" variant={filters.subtree ? "selected" : "control"} onClick={() => set("subtree", !filters.subtree)}>
                  {filters.subtree ? "Including nested" : "Direct only"}
                </Button>
              ) : null}
            </Stack>
          </Field>
          <Field label="Category">
            <Select
              value={filters.category ?? ""}
              onValueChange={(v) => set("category", v)}
              options={[{ value: "", label: "All categories" }, ...CATEGORIES.map((c) => ({ value: c.id, label: c.label, icon: <c.icon style={{ color: c.color }} /> }))]}
              aria-label="Filter by category"
            />
          </Field>
          <Field label="Sort">
            <Select
              value={filters.sort}
              onValueChange={(v) => set("sort", v)}
              options={[{ value: "name", label: "Name · A–Z" }, { value: "edited", label: "Recently edited" }, { value: "quantity", label: "Quantity · high first" }, { value: "value", label: "Value · high first" }]}
              aria-label="Sort items"
            />
          </Field>
          <Field label="Status">
            <div className="flex flex-wrap gap-2">
              {[["low", "Low stock"], ["unlabeled", "No label"]].map(([key, label]) => (
                <Button key={key} size="compact" variant={filters[key as "low"] ? "selected" : "control"} onClick={() => set(key ?? "", !Boolean(filters[key as keyof ItemFilters]))}>
                  {label}
                </Button>
              ))}
            </div>
          </Field>
          {filters.tag ? (
            <Field label="Tag">
              <Badge size="lg" className="w-fit" icon={<X className="cursor-pointer" onClick={() => set("tag")} />}>Tag: {filters.tag}</Badge>
            </Field>
          ) : null}
          <Field label="View">
            <div className="grid grid-cols-2 gap-2">
              <Button variant={view === "grid" ? "selected" : "outline"} aria-label="Grid view" onClick={() => { setView("grid"); localStorage.setItem("unpack.view", "grid") }}>
                <Grid2X2 /> Grid
              </Button>
              <Button variant={view === "table" ? "selected" : "outline"} aria-label="Table view" onClick={() => { setView("table"); localStorage.setItem("unpack.view", "table") }}>
                <List /> Table
              </Button>
            </div>
          </Field>
        </Stack>
      </Drawer>
    </Aside>
  </Page>;
}
function ItemCard({ item, selected, select }: { item: ItemRow; selected: boolean; select(): void }) {
  const { rows, go, adjust } = useUnpack(), run = useRun(), photos = rows?.photos ?? [], [busy, setBusy] = useState(false);
  const delta = async (d: number) => { setBusy(true); try { await run(() => adjust(item, d, "grid").then(() => undefined)) } finally { setBusy(false) } };
  return <Card className={selected ? "ring-2 ring-ion-deep" : ""}><div className="relative aspect-square overflow-hidden"><button className="size-full" onClick={() => go(`/items/${item.id}`)}><Thumb item={item} photos={photos} /></button><Checkbox className="absolute left-2 top-2 bg-paper" checked={selected} onCheckedChange={select} aria-label={`Select ${item.name}`} /></div><div className="p-3"><Link to={`/items/${item.id}`} className="block truncate typ-body-bold hover:underline">{item.name}</Link><div className="mt-1 truncate typ-caption">{pathLabel(item.location_id, rows?.locations ?? [])}</div><div className="mt-3 flex items-center justify-between gap-1"><Button size="iconSm" variant="control" disabled={busy || millstock(item) < 1000} onClick={() => void delta(-1000)}><Minus /></Button><span className="typ-body-bold tabular-nums">{stockUnits(item)} <small className="typ-caption">{item.unit}</small></span><Button size="iconSm" variant="control" disabled={busy} onClick={() => void delta(1000)}><Plus /></Button></div>{lowStock(item) ? <Badge tone="warning" size="sm" className="mt-2">Low stock</Badge> : null}</div></Card>;
}
export function ItemsTable({ items, selected = new Set<string>(), select, all, showPlace = true }: { items: ItemRow[]; selected?: Set<string>; select?(id: string): void; all?(): void; showPlace?: boolean }) {
  const { rows, go } = useUnpack();
  return <Card><Table><TableHeader><TableRow>{select ? <TableHead className="w-8"><Checkbox checked={items.length > 0 && items.every((i) => selected.has(i.id))} onCheckedChange={all} aria-label="Select all" /></TableHead> : null}<TableHead>Item</TableHead><TableHead>Category</TableHead>{showPlace ? <TableHead>Place</TableHead> : null}<TableHead align="end">Stock</TableHead><TableHead>Label</TableHead></TableRow></TableHeader><TableBody>{items.map((item) => <TableRow key={item.id} data-state={selected.has(item.id) ? "selected" : undefined} className="cursor-pointer" onClick={() => go(`/items/${item.id}`)}>{select ? <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(item.id)} onCheckedChange={() => select(item.id)} aria-label={`Select ${item.name}`} /></TableCell> : null}<TableCell wrap><div className="flex items-center gap-2"><div className="size-10 shrink-0 overflow-hidden rounded-sm"><Thumb item={item} photos={rows?.photos ?? []} /></div><div><div className="typ-body-bold">{item.name}</div><div className="typ-caption">{item.details.mpn || item.description}</div></div></div></TableCell><TableCell>{categoryOf(item.details.category).short}</TableCell>{showPlace ? <TableCell>{pathLabel(item.location_id, rows?.locations ?? [])}</TableCell> : null}<TableCell align="end"><span className={lowStock(item) ? "typ-warning" : ""}>{stockUnits(item)} {item.unit}</span></TableCell><TableCell >{item.details.label ?? item.code ?? "—"}</TableCell></TableRow>)}</TableBody></Table></Card>;
}
