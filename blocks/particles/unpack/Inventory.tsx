import { useState } from "react";
import { Badge, Button, Card, CardContent, Drawer, EmptyState, Field, Grid, IconButton, Input, ItemCard, ItemCardAction, PageHeader, Row, Rows, Section, Select, Stack, Text, Tile, useLargeViewport, type TileTone } from "../../src";
import { ArrowRight, Box, CircuitBoard, Coins, Grid2X2, List, MapPin, Package, PackageMinus, Plus, QrCode, ScanLine, Search, SlidersHorizontal, TriangleAlert, Warehouse, Waypoints, X } from "lucide-react";
import { categories, items, pathOf, places } from "./mock";
import { category, money, qty, States } from "./show";
import type { Item, ScreenProps } from "./types";
import { Aside, root } from "./Shell";
import { BinsSection } from "./Bins";

export function Stock({ item, compact = false }: { item: Item; compact?: boolean }) {
  const low = item.min !== null && item.quantity <= item.min;
  return <Stack direction="row" align="center" gap="xs"><IconButton label={`Take one ${item.name}`} size="sm" variant="ghost" onClick={() => {}}><PackageMinus /></IconButton><Text className="min-w-16 text-center" variant={low ? "danger" : "base"}>{qty(item.quantity)} {item.unit}</Text><IconButton label={`Add one ${item.name}`} size="sm" variant="ghost" onClick={() => {}}><Plus /></IconButton>{!compact && low ? <Badge size="sm" tone="danger">Low stock</Badge> : null}</Stack>;
}
export function ItemList({ rows = items, go }: { rows?: Item[]; go: (path: string) => void }) {
  return <Rows>{rows.map((item) => <Row key={item.id} media={<Package />} title={item.name} badges={item.min !== null && item.quantity <= item.min ? <Badge tone="danger" size="sm">Low</Badge> : undefined} description={`${pathOf(item.place).map((p) => p.name).join(" › ") || "Unplaced"} · ${category(item.category)}`} actions={<><Text className="whitespace-nowrap" variant="caption">{qty(item.quantity)} {item.unit}</Text><IconButton label={`Open ${item.name}`} onClick={() => go(`${root}/items/${item.id}`)}><ArrowRight /></IconButton></>} />)}</Rows>;
}

export function Dashboard({ state, go }: ScreenProps) {
  const large = useLargeViewport();
  if (state === "empty") return <><PageHeader title="Make everything findable" description="A personal inventory for components, tools, cables, hardware and consumables." /><Grid columns="auto-lg" gap="lg">{[
    { icon: <QrCode />, n: "1", title: "Print a stack of labels", text: "Random unique QR codes for sticker sheets or a label roll.", action: "Generate labels", path: "/settings/labels" },
    { icon: <Warehouse />, n: "2", title: "Label boxes and drawers", text: "Create a place tree from rooms to shelves, drawers and bins.", action: "Add a place", path: "/places/new" },
    { icon: <Package />, n: "3", title: "Add what you own", text: "Scan its label, its box, or the product's own barcode.", action: "Add an item", path: "/items/new" },
  ].map((step) => <Card key={step.n}><CardContent><Stack gap="md"><Badge tone="neutral">{step.n}</Badge><span className="typ-body [&_svg]:size-6">{step.icon}</span><Text as="h3" variant="heading">{step.title}</Text><Text variant="hint">{step.text}</Text><Button className="w-fit" onClick={() => go(`${root}${step.path}`)}>{step.action}<ArrowRight /></Button></Stack></CardContent></Card>)}</Grid></>;
  const lowItems = items.filter((i) => i.min !== null && i.quantity <= i.min);
  const unplacedItems = items.filter((i) => !i.place);
  const byCategory = ["electronics", "tools", "cables", "printing", "hardware", "consumables"]
    .map((id) => ({ id, count: items.filter((i) => i.category === id).length }))
    .filter((entry) => entry.count > 0);
  const stats: { label: string; value: string | number; to?: string; icon: React.ReactNode; tone: TileTone }[] = [
    { label: "Items", value: items.length, to: `${root}/items`, icon: <Package />, tone: "info" },
    { label: "Units in stock", value: "885", to: `${root}/items?sort=quantity`, icon: <Warehouse />, tone: "materials" },
    { label: "Est. value", value: money(632.48), icon: <Coins />, tone: "success" },
    { label: "Low stock", value: lowItems.length, to: `${root}/items?low=1`, icon: <TriangleAlert />, tone: "warning" },
    { label: "Unplaced", value: unplacedItems.length, to: `${root}/items?unplaced=1`, icon: <MapPin />, tone: "danger" },
    { label: "Places", value: places.length, to: `${root}/places`, icon: <Box />, tone: "transmute" },
  ];
  return <States state={state} area="inventory"><Stack gap="lg"><PageHeader title="Home" description="Workshop inventory · all places" actions={<><Button variant="outline" onClick={() => go(`${root}?dialog=putaway`)}><Waypoints /> Put away</Button><Button variant="outline" onClick={() => go(`${root}?dialog=stock-out`)}><PackageMinus /> Use up</Button>{large ? <Button onClick={() => go(`${root}?dialog=scan`)}><ScanLine /> Scan</Button> : null}</>} />
    <Grid columns={2} gap="md" data-slot="dashboard-stats">
      {stats.map((stat) => (
        <Card key={stat.label} className="rounded-[6px] border-0 p-3 sm:p-4">
          {stat.to ? (
            <button type="button" onClick={() => go(stat.to!)} className="flex w-full items-center gap-3 text-left hover:opacity-75">
              <Tile name={stat.label} icon={stat.icon} tone={stat.tone} className="rounded-sm" />
              <div className="min-w-0"><div className="typ-heading-4 truncate leading-none tabular-nums">{stat.value}</div><div className="typ-caption mt-0.5 truncate leading-tight">{stat.label}</div></div>
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <Tile name={stat.label} icon={stat.icon} tone={stat.tone} className="rounded-sm" />
              <div className="min-w-0"><div className="typ-heading-4 truncate leading-none tabular-nums">{stat.value}</div><div className="typ-caption mt-0.5 truncate leading-tight">{stat.label}</div></div>
            </div>
          )}
        </Card>
      ))}
    </Grid>
    <Stack gap="lg">
      <BinsSection go={go} />
      {lowItems.length ? <Section title="Running low" description="Stock at or below its threshold"><ItemList rows={lowItems} go={go} /></Section> : null}
      {byCategory.length ? <Section title="By category"><Rows>{byCategory.map(({ id, count }) => <Row key={id} media={<CircuitBoard />} title={category(id)} actions={<Badge tone="neutral">{count}</Badge>} />)}</Rows></Section> : null}
    </Stack>
  </Stack></States>;
}

export function ItemsPage({ state, query, go, setDialog }: ScreenProps) {
  const large = useLargeViewport();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const text = query.get("q") ?? "";
  const location = query.get("location") ?? "";
  const cat = query.get("category") ?? "";
  const sort = query.get("sort") ?? "name";
  const low = Boolean(query.get("low"));
  const unplaced = Boolean(query.get("unplaced"));
  const unlabeled = Boolean(query.get("unlabeled"));
  const view = query.get("view") === "table" ? "table" : "grid";
  const setParam = (key: string, value?: string | boolean) => {
    const next = new URLSearchParams(query);
    if (value === undefined || value === "" || value === false || (key === "sort" && value === "name") || (key === "view" && value === "grid")) next.delete(key);
    else next.set(key, value === true ? "1" : String(value));
    go(`${root}/items${next.size ? `?${next}` : ""}`);
  };
  const choosePlace = (value: string) => {
    const next = new URLSearchParams(query);
    if (value === "__all" || value === "__none") next.delete("location"); else next.set("location", value);
    if (value === "__none") next.set("unplaced", "1"); else next.delete("unplaced");
    go(`${root}/items${next.size ? `?${next}` : ""}`);
  };
  const filtered = (text === "none" ? [] : items.filter((item) => {
    if (text) {
      const needle = text.toLowerCase();
      const hay = `${item.name} ${item.description} ${category(item.category)} ${item.mpn} ${item.code ?? ""} ${item.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    if (location && !pathOf(item.place).some((p) => p.id === location)) return false;
    if (unplaced && item.place) return false;
    if (cat && item.category !== cat) return false;
    if (low && !(item.min !== null && item.quantity <= item.min)) return false;
    if (unlabeled && item.code) return false;
    return true;
  })).slice().sort((a, b) => {
    if (sort === "quantity") return b.quantity - a.quantity;
    if (sort === "value") return (b.cost ?? 0) * b.quantity - (a.cost ?? 0) * a.quantity;
    return a.name.localeCompare(b.name);
  });
  const drawerFilterCount = (location || unplaced ? 1 : 0) + (cat ? 1 : 0) + (sort !== "name" ? 1 : 0) + (low ? 1 : 0) + (unlabeled ? 1 : 0);
  const activeFilters = Boolean(text) || drawerFilterCount > 0;
  return <States state={state} area="items">
    <div data-slot="items-search-bar" className="flex items-center border-b border-outline bg-paper">
      <div className="min-w-0 flex-1">
        <Input
          size="lg"
          value={text}
          onChange={(e) => setParam("q", e.target.value)}
          startIcon={<Search />}
          endIcon={text ? <IconButton label="Clear search" size="sm" variant="ghost" onClick={() => setParam("q", "")}><X /></IconButton> : undefined}
          placeholder="Search names, specs, tags, MPN or codes…"
          aria-label="Search items"
          appearance="bare"
          className={text ? "h-11 rounded-none" : "h-11 rounded-none pe-3"}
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
    {!filtered.length ? <EmptyState size="fill" icon={<Package />} title={text ? "Nothing matches" : "Your inventory is empty"} description="Try fewer words or a different category, or add the first item." action={<Button onClick={() => go(`${root}/items/new`)}><Plus /> Add an item</Button>} /> : <div className="mx-auto w-full max-w-6xl p-3 sm:p-4">
      {view === "table" ? <ItemList rows={filtered} go={go} /> : <Grid columns="auto-lg" gap="md">{filtered.map((item) => <ItemCard key={item.id} title={item.name} href={`#${root}/items/${item.id}`} onOpen={() => go(`${root}/items/${item.id}`)} media={<Tile name={item.name} icon={<Package />} />} description={category(item.category)} footer={<><span>{pathOf(item.place).at(-1)?.name ?? "Unplaced"}</span><span>{qty(item.quantity)} {item.unit}</span></>}><ItemCardAction><Stock item={item} compact /></ItemCardAction><Text variant="hint" className="line-clamp-2">{item.description}</Text></ItemCard>)}</Grid>}
      {query.get("selected") ? <Card className="sticky bottom-3 mt-4"><CardContent className="flex flex-wrap items-center gap-3"><Text type="body-bold">2 selected</Text><Button size="sm" onClick={() => setDialog("move")}>Move</Button><Button size="sm" variant="outline" onClick={() => go(`${root}/labels/print?items=resistors,multimeter`)}><QrCode /> Labels</Button><Button size="sm" variant="ghost" onClick={() => go(`${root}/items`)}>Cancel</Button></CardContent></Card> : null}
    </div>}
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
        footer={activeFilters ? <Button width="full" variant="outline" onClick={() => go(`${root}/items`)}>Clear filters</Button> : undefined}
      >
        <Stack gap="lg">
          <Field label="Place">
            <Select
              value={location || (unplaced ? "__none" : "__all")}
              onValueChange={choosePlace}
              options={[{ value: "__all", label: "All places" }, { value: "__none", label: "Unplaced only" }, ...places.map((p) => ({ value: p.id, label: `${"　".repeat(Math.max(0, pathOf(p.id).length - 1))}${p.name}` }))]}
              searchable
              aria-label="Filter by place"
            />
          </Field>
          <Field label="Category">
            <Select
              value={cat}
              onValueChange={(v) => setParam("category", v)}
              options={[{ value: "", label: "All categories" }, ...categories.map((id) => ({ value: id, label: category(id) }))]}
              aria-label="Filter by category"
            />
          </Field>
          <Field label="Sort">
            <Select
              value={sort}
              onValueChange={(v) => setParam("sort", v)}
              options={[{ value: "name", label: "Name · A–Z" }, { value: "quantity", label: "Quantity · high first" }, { value: "value", label: "Value · high first" }]}
              aria-label="Sort items"
            />
          </Field>
          <Field label="Status">
            <div className="flex flex-wrap gap-2">
              {[["low", "Low stock", low], ["unlabeled", "No label", unlabeled]].map(([key, label, active]) => (
                <Button key={key as string} size="compact" variant={active ? "selected" : "control"} onClick={() => setParam(key as string, !active)}>
                  {label as string}
                </Button>
              ))}
            </div>
          </Field>
          <Field label="View">
            <div className="grid grid-cols-2 gap-2">
              <Button variant={view === "grid" ? "selected" : "outline"} aria-label="Grid view" onClick={() => setParam("view", "grid")}>
                <Grid2X2 /> Grid
              </Button>
              <Button variant={view === "table" ? "selected" : "outline"} aria-label="Table view" onClick={() => setParam("view", "table")}>
                <List /> Table
              </Button>
            </div>
          </Field>
        </Stack>
      </Drawer>
    </Aside>
  </States>;
}
