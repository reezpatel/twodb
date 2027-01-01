import {} from "react";
import {} from "@twodb/app-kit";
import { Badge, Button, Card, Grid, Progress, Tile, useLargeViewport, type TileTone } from "@twodb/blocks";
import { ArrowRight, Box, Coins, Download, MapPin, Package, PackageMinus, PackagePlus, Plus, QrCode, ScanLine, TriangleAlert, Warehouse, Waypoints } from "lucide-react";
import { useUnpack } from "../context.tsx";
import { CATEGORIES, categoryOf } from "../catalog.ts";
import { formatMoney, formatQty, lowStock, millstock, stockUnits } from "../domain.ts";
import { Header, Link } from "../common.tsx";
import { BinsSection } from "./Bins.tsx";

export function DashboardPage() {
  const { rows, scan } = useUnpack(), items = rows?.items ?? [], locations = rows?.locations ?? [];
  const large = useLargeViewport();
  const units = items.reduce((n, i) => n + millstock(i), 0), value = items.reduce((n, i) => n + Math.round((i.details.unit_cost_milli ?? 0) * stockUnits(i)), 0);
  const low = items.filter(lowStock), unplaced = items.filter((i) => !i.location_id);
  const categories = CATEGORIES.map((c) => ({ ...c, items: items.filter((i) => i.details.category === c.id), value: items.filter((i) => i.details.category === c.id).reduce((n, i) => n + (i.details.unit_cost_milli ?? 0) * stockUnits(i), 0) })).filter((c) => c.items.length);
  const custom = [...new Set(items.map((i) => i.details.category).filter((c) => !CATEGORIES.some((x) => x.id === c)))];
  for (const id of custom) categories.push({ ...categoryOf(id), items: items.filter((i) => i.details.category === id), value: 0 });
  const stats: { label: string; value: string | number; to?: string; icon: typeof Package; tone: TileTone }[] = [
    { label: "Kinds of items", value: items.length.toLocaleString(), to: "/items", icon: Package, tone: "info" },
    { label: "Total units", value: formatQty(units), to: "/items?sort=quantity", icon: Warehouse, tone: "materials" },
    { label: "Estimated value", value: formatMoney(value), icon: Coins, tone: "success" },
    { label: "Low stock", value: low.length, to: "/items?low=1", icon: TriangleAlert, tone: "warning" },
    { label: "Unplaced", value: unplaced.length, to: "/items?unplaced=1", icon: MapPin, tone: "danger" },
    { label: "Places", value: locations.length, to: "/locations", icon: Box, tone: "transmute" },
  ];
  return <div className="mx-auto w-full max-w-7xl p-4 md:p-6"><Header title="Your inventory" description={items.length ? `${items.length} kinds across ${locations.length} places · ${formatQty(units)} units in stock` : "A home for every thing."} actions={large ? <Button variant="control" onClick={() => scan()}><ScanLine /> Scan</Button> : undefined} />
    {!items.length && !locations.length ? <><Onboarding /><div className="mt-8"><BinsSection /></div></> : <>
      <Grid columns={2} gap="md" data-slot="dashboard-stats" className="mb-8">
        {stats.map(({ label, value, to, icon: Icon, tone }) => (
          <Card key={label} className="rounded-[6px] border-0 p-3 sm:p-4">
            {to ? (
              <Link to={to} className="flex items-center gap-3 hover:opacity-75">
                <Tile name={label} icon={<Icon />} tone={tone} className="rounded-sm" />
                <div className="min-w-0"><dd className="typ-heading-4 truncate leading-none tabular-nums">{value}</dd><dt className="typ-caption mt-0.5 truncate leading-tight">{label}</dt></div>
              </Link>
            ) : (
              <div className="flex items-center gap-3">
                <Tile name={label} icon={<Icon />} tone={tone} className="rounded-sm" />
                <div className="min-w-0"><dd className="typ-heading-4 truncate leading-none tabular-nums">{value}</dd><dt className="typ-caption mt-0.5 truncate leading-tight">{label}</dt></div>
              </div>
            )}
          </Card>
        ))}
      </Grid>
      <div className="mb-8 flex flex-wrap gap-2"><Button variant="outline" onClick={() => scan("stockIn")}><PackagePlus /> Stock in</Button><Button variant="outline" onClick={() => scan("stockOut")}><PackageMinus /> Stock out</Button><Button variant="outline" onClick={() => scan("putaway")}><Waypoints /> Put away</Button></div>
      <div className="space-y-8">
        <BinsSection />
        {low.length ? <section><div className="mb-3 flex items-center"><h2 className="typ-base-strong">Needs restocking</h2><Link to="/items?low=1" className="ml-auto typ-caption hover:underline">All {low.length} →</Link></div><Card>{low.slice(0, 6).map((item) => <Link key={item.id} to={`/items/${item.id}`} className="flex items-center gap-3 border-b border-outline p-3 last:border-0"><TriangleAlert className="typ-warning" /><div className="min-w-0 flex-1"><div className="typ-body-bold">{item.name}</div><div className="typ-caption">{stockUnits(item)} left · minimum {formatQty(item.details.min_quantity_milli ?? 0)} {item.unit}</div></div><ArrowRight /></Link>)}</Card></section> : null}
        {categories.length ? <section><h2 className="mb-3 typ-base-strong">Categories</h2><Card className="space-y-3 p-4">{categories.map((c) => <Link key={c.id} to={`/items?category=${c.id}`} className="block"><div className="mb-1 flex items-center gap-2"><c.icon style={{ color: c.color }} className="size-4" /><span className="typ-body-bold">{c.label}</span><span className="ml-auto typ-caption">{c.items.length} items{value ? ` · ${formatMoney(c.value)}` : ""}</span></div><Progress label={c.label} value={c.items.length / items.length * 100} /></Link>)}</Card></section> : null}
      </div></>}
  </div>;
}
function Onboarding() {
  const { scan } = useUnpack();
  const large = useLargeViewport();
  return <div className="mx-auto max-w-4xl py-4"><Card hatched className="p-6 md:p-10"><h2 className="typ-heading-3">Everything has a place.</h2><p className="mt-2 max-w-xl typ-body-muted">Unpack keeps your physical inventory searchable: where things live, how many remain, what they cost, and their photos, specs and history.</p><div className="mt-8 grid gap-4 sm:grid-cols-3">{[{ n: "1", title: "Make places", text: "Start with a room, then nest shelves, drawers and boxes.", icon: Box }, { n: "2", title: "Add or import", text: "Create an item, or bring a spreadsheet through CSV import.", icon: Package }, { n: "3", title: "Label & scan", text: "Generate QR labels, then stock, move and find things by scanning.", icon: QrCode }].map(({ n, title, text, icon: Icon }) => <div key={n} className="rounded-lg border border-outline bg-paper p-4"><div className="mb-4 flex items-center justify-between"><Icon className="typ-hint" /><Badge>{n}</Badge></div><h3 className="typ-body-bold">{title}</h3><p className="mt-1 typ-caption">{text}</p></div>)}</div><div className="mt-8 flex flex-wrap gap-2"><Link to="/items/new"><Button><Plus /> Add your first item</Button></Link><Link to="/locations/new"><Button variant="outline"><Box /> Create a place</Button></Link>{large ? <Button variant="outline" onClick={() => scan()}><ScanLine /> Scan a label</Button> : null}<Link to="/settings/data"><Button variant="outline"><Download /> Import CSV</Button></Link></div></Card></div>;
}
