import { Badge, Button, Card, CardContent, EmptyState, Field, Grid, IconButton, Input, PageHeader, Row, Rows, Section, Select, Stack, Switch, Text, Textarea } from "../../src";
import { ArrowRight, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, MapPinOff, MoveRight, Pencil, Plus, Printer, Trash2, Warehouse, Waypoints } from "lucide-react";
import { items, pathOf, places } from "./mock";
import { ItemList } from "./Inventory";
import { States } from "./show";
import type { Place, ScreenProps } from "./types";
import { root } from "./Shell";

export function PlacesPage({ state, query, go, setDialog }: ScreenProps) {
  const q = query.get("q")?.toLowerCase() ?? "";
  const shown = places.filter((p) => !q || `${pathOf(p.id).map((x) => x.name).join(" ")} ${p.kind} ${p.code} ${p.description}`.toLowerCase().includes(q));
  const children = (p: Place) => places.filter((other) => other.parent === p.id);
  const line = (p: Place, depth = 0): React.ReactNode => <div key={p.id}><Row media={<IconButton label={`Expand ${p.name}`} size="sm" variant="ghost">{children(p).length ? <ChevronDown /> : <ChevronRight />}</IconButton>} title={<span style={{ paddingInlineStart: `${depth * 12}px` }}>{p.name}</span>} badges={<Badge tone="neutral">{p.kind}</Badge>} description={`${p.items} here · ${p.total} including nested${p.code ? ` · ${p.code}` : ""}`} actions={<><IconButton label={`Add inside ${p.name}`} onClick={() => go(`${root}/places/new?parent=${p.id}`)}><Plus /></IconButton><IconButton label={`Open ${p.name}`} onClick={() => go(`${root}/places/${p.id}`)}><ArrowRight /></IconButton></>} />{!query.get("collapsed") && children(p).map((child) => line(child, depth + 1))}</div>;
  return <States state={state} area="places"><PageHeader title="Places" description="Rooms, shelves, drawers, boxes and everything inside them" actions={<><Button variant="outline" onClick={() => setDialog("putaway")}><Waypoints /> Put away</Button><Button onClick={() => go(`${root}/places/new`)}><Plus /> Add place</Button></>} />
    <Stack direction="row" wrap gap="sm" className="mb-4"><Input aria-label="Filter places" placeholder={`Filter ${places.length} places…`} defaultValue={q} /><IconButton label="Expand all"><ChevronsUpDown /></IconButton><IconButton label="Collapse all" onClick={() => go(`${root}/places?collapsed=1`)}><ChevronsDownUp /></IconButton></Stack>
    {!places.length || state === "empty" ? <EmptyState icon={<Warehouse />} title="No places yet" description="Start big (Workshop), then add what is inside (Shelf A → SMD box 1)." action={<Button onClick={() => go(`${root}/places/new`)}>Add your first place</Button>} /> : !shown.length ? <EmptyState title="No places match" description="Try a room, kind, label or a word in its description." /> : <Rows>{shown.filter((p) => q || !p.parent).map((p) => line(p))}</Rows>}
    <Button variant="link" className="mt-4" onClick={() => go(`${root}/items?unplaced=1`)}><MapPinOff /> 1 unplaced item: give it a home</Button>
  </States>;
}

export function PlacePage({ state, id, go, setDialog }: ScreenProps & { id: string }) {
  const place = places.find((p) => p.id === id);
  if (state === "not-found" || !place) return <States state="not-found" area="Place">{null}</States>;
  const inside = places.filter((p) => p.parent === place.id);
  const direct = items.filter((i) => i.place === place.id);
  return <States state={state} area="place"><Stack gap="lg"><PageHeader eyebrow={<Button variant="link" size="sm" onClick={() => go(`${root}/places`)}>Places</Button>} title={place.name} description={place.description} badges={<Badge tone="neutral">{place.kind}</Badge>} actions={<><Button variant="outline" onClick={() => setDialog("putaway")}><Waypoints /> Put away here</Button><Button onClick={() => go(`${root}/items/new?loc=${place.id}`)}><Plus /> Add item</Button></>} />
    <Grid columns="auto-lg" gap="md"><Card><CardContent><Text variant="caption">Items here</Text><Text variant="heading">{place.items}</Text></CardContent></Card><Card><CardContent><Text variant="caption">Including nested</Text><Text variant="heading">{place.total}</Text></CardContent></Card><Card><CardContent><Text variant="caption">Places inside</Text><Text variant="heading">{inside.length}</Text></CardContent></Card><Card><CardContent><Text variant="caption">Label</Text><Text className="font-mono">{place.code ?? "None"}</Text></CardContent></Card></Grid>
    <Stack direction="row" wrap gap="sm"><Button variant="outline" size="sm" onClick={() => go(`${root}/places/${place.id}/edit`)}><Pencil /> Edit</Button><Button variant="outline" size="sm" onClick={() => setDialog("move-place")}><MoveRight /> Move</Button><Button variant="outline" size="sm" onClick={() => go(`${root}/places/new?parent=${place.id}`)}><Plus /> Place inside</Button><Button variant="outline" size="sm" onClick={() => go(`${root}/labels/print?places=${place.id}`)}><Printer /> Print label</Button></Stack>
    <Section title="Places inside"><Rows>{inside.map((p) => <Row key={p.id} media={<Warehouse />} title={p.name} description={`${p.total} items · ${p.kind}`} actions={<IconButton label={`Open ${p.name}`} onClick={() => go(`${root}/places/${p.id}`)}><ArrowRight /></IconButton>} />)}</Rows></Section>
    <Section title="Items here" description="Direct contents; nested places remain separate"><ItemList rows={direct} go={go} /></Section>
  </Stack></States>;
}

export function PlaceEditor({ state, id, query, go }: ScreenProps & { id?: string }) {
  const place = places.find((p) => p.id === id) ?? places[0]!;
  return <States state={state} area="place editor"><PageHeader title={id ? `Edit ${place.name}` : "New place"} description="Use a place tree that matches how you physically look for things." />
    <form onSubmit={(e) => { e.preventDefault(); go(id ? `${root}/places/${id}` : `${root}/places/workshop`); }}><Card><CardContent><Stack gap="md"><Field label="Name"><Input defaultValue={id ? place.name : ""} placeholder="e.g. SMD resistors box, Shelf B" autoFocus /></Field><Field label="Kind"><Select defaultValue={place.kind} options={["room", "cabinet", "shelf", "rack", "drawer", "organizer", "bin", "box", "bag", "other"].map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))} /></Field><Field label="Inside" hint="Moving is cycle-safe"><Select defaultValue={query.get("parent") ?? place.parent ?? ""} options={[{ value: "", label: "Top level" }, ...places.filter((p) => p.id !== id).map((p) => ({ value: p.id, label: pathOf(p.id).map((x) => x.name).join(" › ") }))]} /></Field><Field label="Description"><Textarea defaultValue={id ? place.description : ""} rows={3} /></Field><label className="typ-body flex items-center justify-between"><span>Generate a label</span><Switch defaultChecked={!id} /></label><Field label="Printed label"><Input defaultValue={place.code ?? ""} /></Field><Field label="Photo"><Input type="file" accept="image/jpeg,image/png,image/webp" /></Field><Stack direction="row" wrap><Button type="submit">Save place</Button>{!id ? <Button type="button" variant="outline">Save & add another</Button> : null}<Button type="button" variant="ghost" onClick={() => go(id ? `${root}/places/${id}` : `${root}/places`)}>Cancel</Button>{id ? <Button type="button" variant="danger" onClick={() => go(`${root}/places/${id}?dialog=delete`)}><Trash2 /> Delete</Button> : null}</Stack></Stack></CardContent></Card></form>
  </States>;
}
