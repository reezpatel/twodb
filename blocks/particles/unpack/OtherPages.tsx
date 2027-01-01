import type { ReactNode } from "react";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Field, Grid, Input, OpenRow, OpenRows, PageHeader, PaneHead, Row, Rows, Section, Select, Stack, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, useLargeViewport } from "../../src";
import { ArrowLeftRight, Download, FileUp, History, MonitorCheck, Printer, QrCode, RefreshCw, ScanLine, Sparkles } from "lucide-react";
import { activity, batches, items } from "./mock";
import { States } from "./show";
import { useToast } from "../parts/toasts";
import type { ScreenProps } from "./types";
import { root } from "./Shell";

const label = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;
function QR({ code }: { code: string }) {
  return <svg aria-label={`QR ${label(code)}`} viewBox="0 0 25 25" className="size-20 bg-white"><rect width="25" height="25" fill="white" />{Array.from({ length: 625 }, (_, i) => { const x = i % 25; const y = Math.floor(i / 25); const finder = (a: number, b: number) => x >= a && x < a + 7 && y >= b && y < b + 7 && (x === a || x === a + 6 || y === b || y === b + 6 || (x >= a + 2 && x <= a + 4 && y >= b + 2 && y <= b + 4)); const on = finder(1, 1) || finder(17, 1) || finder(1, 17) || ((x * 7 + y * 11 + code.charCodeAt((x + y) % code.length)) % 5 < 2 && x > 8 && y > 8); return on ? <rect key={i} x={x} y={y} width="1" height="1" fill="currentColor" /> : null; })}</svg>;
}
export function LabelsPage({ state, go, embedded = false }: ScreenProps & { embedded?: boolean }) {
  return <States state={state} area="labels"><div className={embedded ? "space-y-6 p-4 md:p-6" : "space-y-6"}>{!embedded ? <PageHeader title="Labels" description="Unique, non-sequential codes for items and places. Assigned labels are never silently reused." /> : null}
    <Card hatched><CardContent><Grid columns="main-side" gap="lg"><Stack gap="md"><Text as="h3" variant="heading">Generate a batch</Text><Text variant="hint">Six-character Crockford codes. A code generated in the last seven days or currently in use is never reissued.</Text><Stack direction="row" wrap gap="sm">{[24, 50, 100, 200].map((n) => <Button key={n} size="sm" variant={n === 24 ? "primary" : "outline"}>{n}{n === 24 ? " · 1 sheet" : ""}</Button>)}</Stack><Grid columns="auto-lg" gap="sm"><Field label="Count"><Input type="number" min={1} max={1000} defaultValue={24} /></Field><Field label="Note"><Input placeholder="e.g. workshop drawers" /></Field></Grid><Button className="w-fit" onClick={() => go(`${root}/labels/batch/workshop`)}><Sparkles /> Generate 24 & print</Button></Stack><div className="grid grid-cols-3 gap-2">{batches[0]!.codes.slice(0, 6).map((c) => <Card key={c}><CardContent className="p-2 text-center"><QR code={c} /><Text>{label(c)}</Text></CardContent></Card>)}</div></Grid></CardContent></Card>
    <Section title="Batch history"><Rows>{batches.map((b) => <Row key={b.id} media={<QrCode />} title={b.note || `${b.count} labels`} description={`${b.created} · ${b.used} used · ${b.count - b.used} available`} actions={<Button size="sm" variant="outline" onClick={() => go(`${root}/labels/batch/${b.id}`)}>Open batch</Button>} />)}</Rows></Section>
  </div></States>;
}
export function BatchPage({ state, id, query, go }: ScreenProps & { id: string }) {
  const batch = batches.find((b) => b.id === id);
  if (state === "not-found" || !batch) return <States state="not-found" area="Label batch">{null}</States>;
  const unused = query.get("used") !== "1";
  return <States state={state} area="batch"><PageHeader title={batch.note} description={`${batch.created} · ${batch.used} of ${batch.count} assigned`} actions={<Button onClick={() => go(`${root}/labels/print?batch=${batch.id}`)}><Printer /> Print batch</Button>} />
    <Stack direction="row" wrap gap="sm"><Button size="sm" variant={unused ? "primary" : "outline"}>Unused only</Button><Button size="sm" variant={!unused ? "primary" : "outline"} onClick={() => go(`${root}/labels/batch/${id}?used=1`)}>All codes</Button></Stack>
    <Grid columns="auto-lg" gap="md">{batch.codes.slice(0, unused ? 6 : 8).map((code, i) => <Card key={code}><CardContent className="grid place-items-center gap-2"><QR code={code} /><Text>{label(code)}</Text><Badge tone={i < 2 && !unused ? "success" : "neutral"}>{i < 2 && !unused ? "Assigned" : "Unused"}</Badge></CardContent></Card>)}</Grid>
  </States>;
}
export const layouts = [
  { id: "a4-65", name: "A4 · 65 labels · 38.1 × 21.2 mm", per: 65, w: 38.1, h: 21.2 },
  { id: "a4-40", name: "A4 · 40 labels · 48.5 × 25.4 mm", per: 40, w: 48.5, h: 25.4 },
  { id: "a4-24", name: "A4 · 24 labels · 70 × 37 mm", per: 24, w: 70, h: 37 },
  { id: "letter-30", name: "US Letter · 30 labels · 66.675 × 25.4 mm", per: 30, w: 66.675, h: 25.4 },
  { id: "roll-50", name: "Roll · 50 × 25 mm", per: 1, w: 50, h: 25 },
  { id: "roll-40", name: "Roll · 40 × 30 mm", per: 1, w: 40, h: 30 },
  { id: "brother-62", name: "Brother · 62 × 29 mm", per: 1, w: 62, h: 29 },
];
export function PrintPage({ state, query }: ScreenProps) {
  const codes = batches[0]!.codes;
  return <States state={state} area="print studio"><PageHeader title="Print labels" description="Physical-size preview with reusable stock settings. First-sheet offsets are not persisted." />
    <Grid columns="main-side" gap="lg"><Card><CardContent><Stack gap="md"><Field label="Label stock"><Select defaultValue={query.get("layout") ?? "a4-24"} options={layouts.map((l) => ({ value: l.id, label: l.name }))} /></Field><Field label="QR contains"><Select defaultValue="code" options={[{ value: "code", label: "Code only · robust at small sizes" }, { value: "link", label: "Deep link · opens Unpack" }]} /></Field><Grid columns="auto-lg" gap="sm"><Field label="Copies"><Input type="number" min={1} max={10} defaultValue={1} /></Field><Field label="Skip first"><Input type="number" min={0} max={23} defaultValue={state === "offset" ? 4 : 0} /></Field></Grid><label className="typ-body flex items-center justify-between"><span>Print item/place name</span><Switch defaultChecked={state !== "code-only"} /></label><Button><Printer /> Print {codes.length} labels</Button></Stack></CardContent></Card>
      <Card><CardContent><div className="typ-body grid aspect-[1/1.414] grid-cols-3 gap-2 border border-outline bg-white p-4">{codes.slice(0, 6).map((c) => <div key={c} className="flex items-center gap-1 border border-stone-300 p-1"><QR code={c} /><span className="typ-tag">{label(c)}</span></div>)}</div><Text variant="caption" className="mt-3">A4 · 24-up · page 1 of 1 · 70 × 37 mm labels</Text></CardContent></Card></Grid>
  </States>;
}
export function ActivityPage({ state, embedded = false }: ScreenProps & { embedded?: boolean }) {
  const groups = [...new Set(activity.map((a) => a.day))];
  return <States state={state} area="activity"><div className={embedded ? "space-y-6 p-4 md:p-6" : "space-y-6"}>{!embedded ? <PageHeader title="Activity" description="Every add, move, stock change and label — newest first." /> : null}
    {state === "empty" ? <EmptyState icon={<History />} title="Nothing has happened yet" /> : <Stack gap="lg">{groups.map((day) => <Section key={day} title={day}><Rows>{activity.filter((a) => a.day === day).map((e) => <Row key={e.id} media={<History />} title={e.name} badges={<Badge tone="neutral">{e.action}</Badge>} description={e.detail} actions={<Text variant="caption">{e.at}</Text>} />)}</Rows></Section>)}</Stack>}
    <Button variant="outline" disabled={state === "loading-more"}>{state === "loading-more" ? "Loading…" : "Load older"}</Button>
  </div></States>;
}

type SettingsPartId = "labels" | "activity" | "data" | "scanner";
const SETTINGS_PARTS: { id: SettingsPartId; label: string; about: string; icon: ReactNode }[] = [
  { id: "labels", label: "Generate QR & labels", about: "Generate QR batches and print sticker sheets or rolls", icon: <QrCode /> },
  { id: "activity", label: "Activity", about: "Additions, moves, stock changes and label history", icon: <History /> },
  { id: "data", label: "Import & export", about: "Export CSV backups or import spreadsheets", icon: <ArrowLeftRight /> },
  { id: "scanner", label: "Scanner", about: "Confirmation sound and keyboard shortcuts", icon: <ScanLine /> },
];

export function SettingsPage(props: ScreenProps & { part?: string }) {
  const { state, go, part } = props;
  const large = useLargeViewport();
  const toast = useToast();
  const forcedPart = !part && (state === "preview" || state === "errors") ? "data" : part;
  const selected = SETTINGS_PARTS.find((p) => p.id === forcedPart)?.id;
  const activePart = selected ?? (large ? "labels" : undefined);

  const list = (
    <div data-slot="settings-list" className={large ? "flex w-72 shrink-0 flex-col border-r border-outline" : "flex flex-1 flex-col"}>
      {large ? <PaneHead level={1} title="Settings" /> : null}
      <Stack grow>
        <OpenRows label="Settings">
          {SETTINGS_PARTS.map((entry) => (
            <OpenRow
              key={entry.id}
              media={entry.icon}
              title={entry.label}
              description={entry.about}
              active={entry.id === activePart}
              onOpen={() => go(`${root}/settings/${entry.id}`)}
            />
          ))}
          <OpenRow
            media={<RefreshCw />}
            title="Sync now"
            description="Sync inventory and photos with your workspace"
            onOpen={() => toast("Inventory synced")}
          />
          <OpenRow
            media={<MonitorCheck />}
            title="Workspaces & sync"
            description="Switch workspace, manage sync and account"
            onOpen={() => toast("Workspace selection belongs to the hub", "info")}
          />
        </OpenRows>
      </Stack>
    </div>
  );

  const detail = activePart ? (
    <div className="flex min-h-full flex-col">
      <PaneHead title={SETTINGS_PARTS.find((p) => p.id === activePart)!.label} onBack={() => go(`${root}/settings`)} />
      {activePart === "labels" ? <LabelsPage {...props} embedded /> : null}
      {activePart === "activity" ? <ActivityPage {...props} embedded /> : null}
      {activePart === "data" ? (
        <States state={state} area="settings">
          <div className="space-y-6 p-4 md:p-6">
            <Grid columns="main-side" gap="lg">
              <Section title="Data">
                <Card>
                  <CardContent>
                    <Stack gap="lg">
                      <Row media={<Download />} title="Export items" description="Works offline from the same synchronized inventory. Spreadsheet-safe RFC 4180 CSV." actions={<Button variant="outline" size="sm">Download CSV</Button>} />
                      <Row media={<FileUp />} title="Import items" description="Choose a CSV with a header row. Exported files re-import cleanly." actions={<Button variant="outline" size="sm">Choose CSV…</Button>} />
                      <details><summary className="typ-caption-strong cursor-pointer">Recognised columns</summary><Text variant="hint" className="mt-2">Name (required), Label, Category, Quantity, Unit, Min stock, Location (A &gt; B &gt; C), Tags, Barcodes, Part number, Manufacturer, Supplier, Unit cost, Purchase URL, Datasheet URL, Description, Notes and Specs.</Text></details>
                    </Stack>
                  </CardContent>
                </Card>
              </Section>
              <Section title="CSV preview">
                <Card>
                  <CardContent>
                    {state === "preview" || state === "errors" ? (
                      <Stack gap="md">
                        <Alert tone={state === "errors" ? "danger" : "success"} icon title={state === "errors" ? "2 of 5 rows need attention" : "5 items are ready"}>No items are saved during preview. Missing locations will be created in their named path.</Alert>
                        <Table><TableHeader><TableRow><TableHead>Row</TableHead><TableHead>Name</TableHead><TableHead>Result</TableHead></TableRow></TableHeader><TableBody>{items.slice(0, 3).map((item, i) => <TableRow key={item.id}><TableCell>{i + 2}</TableCell><TableCell>{item.name}</TableCell><TableCell>{state === "errors" && i === 1 ? "Invalid quantity" : "Ready"}</TableCell></TableRow>)}</TableBody></Table>
                        <Button disabled={state === "errors"}>Import 5 items</Button>
                      </Stack>
                    ) : (
                      <EmptyState icon={<FileUp />} title="Choose a CSV to preview" description="Rows are validated before anything is committed; errors identify their original spreadsheet row." />
                    )}
                  </CardContent>
                </Card>
              </Section>
            </Grid>
          </div>
        </States>
      ) : null}
      {activePart === "scanner" ? (
        <div className="p-4 md:p-6">
          <Section title="Scanner & shortcuts">
            <Rows>
              <Row title="Scan sound" description="A short confirmation after a recognised code" actions={<Switch defaultChecked />} />
              <Row title="Keyboard" description="S scan · N new item · / or Ctrl/Cmd+K search · USB/Bluetooth wedge scanners" />
            </Rows>
          </Section>
        </div>
      ) : null}
    </div>
  ) : null;

  if (large) {
    return (
      <div className="flex min-h-full w-full">
        {list}
        <div className="min-w-0 flex-1">{detail}</div>
      </div>
    );
  }
  return selected ? detail : list;
}
