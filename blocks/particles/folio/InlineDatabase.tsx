import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Columns3, Database, ExternalLink, Filter, Image, LayoutList, Maximize2, MoreHorizontal, Plus, Search, Settings2, Table2 } from "lucide-react";
import { useState } from "react";
import { Button, Chip, DataGrid, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, FindDialog, FormDialog, IconButton, Input, MonthGrid, PeopleValues, Stack, TagValues, Text, TextValue, Toolbar, ViewTabs, type GridColumn, type GridLine, type MonthDay } from "../../src";
import { areaColor, projects, root, statusColor, type Project } from "./mock";
import type { ScreenProps } from "./types";

export type InlineView = "table" | "board" | "calendar" | "list" | "gallery";
const inlineViews = [
  { id: "table", name: "Table", icon: <Table2 /> },
  { id: "board", name: "Board", icon: <Columns3 /> },
  { id: "calendar", name: "Calendar", icon: <CalendarDays /> },
  { id: "list", name: "List", icon: <LayoutList /> },
  { id: "gallery", name: "Gallery", icon: <Image /> },
];
const columns: GridColumn[] = [
  { id: "title", name: "Project", width: 205 },
  { id: "status", name: "Status", width: 120 },
  { id: "area", name: "Area", width: 125 },
  { id: "owner", name: "Owner", width: 160 },
  { id: "due", name: "Due date", width: 118 },
  { id: "progress", name: "Progress", width: 90, align: "end" },
];

export interface InlineBlock {
  id: string;
  kind: string;
  content: Record<string, unknown>;
}
interface DrawHow { canEdit: boolean; change: (content: Record<string, unknown>) => void; remove: () => void }

/** A database inside the text. It never changes the kind of the page that contains it. */
export function InlineDatabase({ block, how, go, toast }: { block: InlineBlock; how: DrawHow; go: ScreenProps["go"]; toast: ScreenProps["toast"] }) {
  const requested = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("inline");
  const database = requested === "new" || requested === "error" || requested === "loading" ? requested : String(block.content.database ?? "projects");
  const view = (block.content.view as InlineView | undefined) ?? "table";
  const fresh = database === "new";
  const unavailable = database === "error";
  const loading = database === "loading";
  const [rows, setRows] = useState<Project[]>(fresh ? [] : projects.slice(0, 5));
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>();
  const [name, setName] = useState(fresh ? "Untitled database" : database === "research" ? "Research repository" : "Projects");
  const [editingName, setEditingName] = useState(false);
  const shownView = requested && inlineViews.some((item) => item.id === requested) ? requested as InlineView : view;
  const shown = unavailable ? [] : rows.filter((row) => (!query || `${row.title} ${row.owner} ${row.status}`.toLowerCase().includes(query.toLowerCase())) && (!filter || row.status === filter));
  const open = (row: Project) => go(`${root}/p/row-${row.id}`);
  const changeView = (next: string) => how.change({ ...block.content, view: next });
  const addRow = (title: string) => {
    const next: Project = { id: `inline-${Date.now()}`, title, icon: "📄", status: "Planned", area: "Product", owner: "Maya Chen", due: "2027-03-31", priority: "Medium", progress: 0, budget: 0, description: "A new row created inside the document.", updated: "Just now" };
    setRows((all) => [...all, next]); setAdding(false); toast("Row added to the inline database.");
  };

  return <section aria-label={`Inline database: ${name}`} data-inline-database className="my-4 overflow-hidden rounded-md border border-outline bg-paper" onPointerDown={(event) => event.stopPropagation()}>
    <Stack direction="row" align="center" gap="sm" padding="sm" divider="bottom">
      <span aria-hidden className="typ-base">{fresh ? "▦" : "◫"}</span>
      {editingName ? <Input aria-label="Database title" size="compact" span="sm" autoFocus value={name} onChange={(event) => setName(event.target.value)} onBlur={() => setEditingName(false)} onKeyDown={(event) => event.key === "Enter" && setEditingName(false)} /> : <button type="button" className="typ-body-bold min-w-0 flex-1 truncate text-left outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => setEditingName(true)}>{name}</button>}
      <Text variant="hint" className="hidden sm:block">Inline</Text>
      <IconButton label="Open full database" size="sm" onClick={() => go(`${root}/db/${database}`)}><ExternalLink /></IconButton>
      <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Inline database actions" size="sm"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setEditingName(true)}>Rename inline view</DropdownMenuItem><DropdownMenuItem onSelect={() => toast("The database link was copied.")}>Copy link</DropdownMenuItem><DropdownMenuItem onSelect={() => go(`${root}/db/${fresh ? "research" : database}`)}><Maximize2 /> Open full database</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" disabled={!how.canEdit} onSelect={how.remove}>Remove from this page</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    </Stack>
    <ViewTabs label="Inline database views" tabs={inlineViews} active={shownView} onPick={changeView} after={how.canEdit ? <IconButton label="Add a view" size="sm" onClick={() => toast("A new view was added in this preview.")}><Plus /></IconButton> : null} actions={<>
      <IconButton label="Search inline database" size="sm" active={search} onClick={() => { setSearch(!search); setQuery(""); }}><Search /></IconButton>
      <DropdownMenu><DropdownMenuTrigger asChild><Button size="compact" variant="quiet"><Filter />{filter ? "1" : ""}</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setFilter(undefined)}>All statuses</DropdownMenuItem>{Object.keys(statusColor).map((status) => <DropdownMenuItem key={status} onSelect={() => setFilter(status)}>{status}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
      <IconButton label="Inline database properties" size="sm" onClick={() => toast("Choose which properties are visible in this inline view.", "info")}><Settings2 /></IconButton>
    </>} />
    {search || filter ? <Toolbar label="Inline database filters" wrap>{search ? <Input aria-label="Search inline rows" autoFocus size="compact" span="sm" startIcon={<Search />} placeholder="Find a row…" value={query} onChange={(event) => setQuery(event.target.value)} /> : null}{filter ? <Chip size="sm" tone="info" onRemove={() => setFilter(undefined)}>Status: {filter}</Chip> : null}<Text variant="caption">{shown.length} of {rows.length} rows</Text></Toolbar> : null}
    {loading ? <Stack padding="md"><Text variant="muted">Loading inline database…</Text></Stack> : unavailable ? <EmptyState icon={<Database />} title="This database is unavailable" description="It may have been deleted. The text around it is unchanged." action={<Button size="sm" variant="secondary" onClick={how.remove}>Remove inline view</Button>} /> : shown.length ? <InlineBody view={shownView} rows={shown} open={open} onAdd={() => setAdding(true)} /> : <EmptyState icon={<Database />} title={query || filter ? "No matching rows" : "Start this database here"} description={query || filter ? "Try another search or clear the filter." : "Add the first row without leaving your document. The surrounding text stays exactly where it is."} action={query || filter ? <Button variant="secondary" size="sm" onClick={() => { setQuery(""); setFilter(undefined); }}>Clear filters</Button> : <Button size="sm" onClick={() => setAdding(true)}><Plus /> New row</Button>} />}
    {adding ? <NewInlineRow close={() => setAdding(false)} add={addRow} /> : null}
  </section>;
}

function InlineBody({ view, rows, open, onAdd }: { view: InlineView; rows: Project[]; open: (row: Project) => void; onAdd: () => void }) {
  const lines: GridLine<Project>[] = rows.map((row) => ({ kind: "row", key: row.id, row }));
  if (view === "table") return <DataGrid<Project> label="Inline projects" height="inside" columns={columns} lines={lines} cell={(row, column) => column === "status" ? <TagValues tags={[{ id: row.status, name: row.status, color: statusColor[row.status] }]} /> : column === "area" ? <TagValues tags={[{ id: row.area, name: row.area, color: areaColor[row.area] }]} /> : column === "owner" ? <PeopleValues names={[row.owner]} /> : column === "due" ? <TextValue>{new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${row.due}T12:00:00Z`))}</TextValue> : column === "progress" ? <TextValue tone="number">{row.progress}%</TextValue> : <TextValue>{row.icon} {row.title}</TextValue>} nameOf={(row) => row.title} textOf={(row, column) => column === "title" ? row.title : column === "owner" ? row.owner : column === "status" ? row.status : ""} onOpen={open} onAdd={() => { onAdd(); return undefined; }} />;
  if (view === "board") return <div className="grid grid-cols-1 gap-3 overflow-x-auto p-3 sm:grid-cols-3">{(["Planned", "In progress", "Review"] as const).map((status) => <Stack key={status} gap="sm"><Stack direction="row" align="center" gap="xs"><Chip readOnly size="sm" tone={status === "In progress" ? "info" : status === "Review" ? "warning" : "neutral"} dot>{status}</Chip><Text variant="caption">{rows.filter((row) => row.status === status).length}</Text></Stack>{rows.filter((row) => row.status === status).map((row) => <button type="button" key={row.id} className="rounded-md border border-outline bg-card p-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => open(row)}><Text type="body-bold">{row.icon} {row.title}</Text><Text variant="caption" className="mt-1 line-clamp-2">{row.description}</Text></button>)}<Button size="compact" variant="quiet" onClick={onAdd}><Plus /> New</Button></Stack>)}</div>;
  if (view === "calendar") return <Stack className="h-96"><Toolbar label="Inline calendar"><IconButton label="Previous month" size="sm"><ChevronLeft /></IconButton><Text type="body-bold">March 2027</Text><IconButton label="Next month" size="sm"><ChevronRight /></IconButton></Toolbar><MonthGrid days={calendarDays(rows)} onOpen={(id) => { const row = rows.find((item) => item.id === id); if (row) open(row); }} onDay={() => {}} nouns={["project", "projects"]} /></Stack>;
  if (view === "gallery") return <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-3 p-3">{rows.map((row) => <button key={row.id} type="button" className="overflow-hidden rounded-md border border-outline text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => open(row)}><span aria-hidden className="typ-heading-2 flex h-20 items-center justify-center bg-stone">{row.icon}</span><Stack gap="xs" padding="sm"><Text type="body-bold">{row.title}</Text><TagValues tags={[{ id: row.status, name: row.status, color: statusColor[row.status] }]} /></Stack></button>)}</div>;
  return <Stack>{rows.map((row) => <button key={row.id} type="button" className="flex min-h-11 items-center gap-3 border-b border-outline px-3 py-2 text-left hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => open(row)}><Text type="body-bold" grow truncate>{row.icon} {row.title}</Text><TagValues tags={[{ id: row.status, name: row.status, color: statusColor[row.status] }]} /><ChevronRight className="size-4 shrink-0" /></button>)}</Stack>;
}

function calendarDays(rows: Project[]): MonthDay[] {
  const first = new Date("2027-03-01T12:00:00Z");
  const monday = new Date(first); monday.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(monday); date.setUTCDate(monday.getUTCDate() + i);
    const id = date.toISOString().slice(0, 10);
    return { id, name: new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" }).format(date), weekday: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(date), number: String(date.getUTCDate()), outside: date.getUTCMonth() !== 2, events: rows.filter((row) => row.due === id).map((row) => ({ id: row.id, title: row.title, color: statusColor[row.status] })) };
  });
}

export function PickInlineDatabase({ onPick }: { onPick: (database: string | undefined) => void }) {
  const [text, setText] = useState("");
  const options = [
    { id: "new", label: text ? `New database “${text}”` : "New empty database", about: "Created under this page; only the view is inserted in the text", icon: <Plus /> },
    ...[{ id: "projects", title: "Projects", icon: "◫", about: "Product · 7 records" }, { id: "research", title: "Research repository", icon: "🔎", about: "Product · linked view" }].filter((item) => item.title.toLowerCase().includes(text.toLowerCase())).map((item) => ({ id: item.id, label: item.title, about: item.about, icon: <span aria-hidden className="typ-base">{item.icon}</span> })),
  ];
  return <FindDialog title="Add an inline database" placeholder="Find a database, or name a new one" text={text} onText={setText} options={options} empty="No database with this name." onPick={onPick} onClose={() => onPick(undefined)} />;
}

function NewInlineRow({ close, add }: { close: () => void; add: (title: string) => void }) {
  const [title, setTitle] = useState("");
  return <FormDialog open onOpenChange={(open) => !open && close()} title="New row" description="The row is a page of the database. Its content stays available when you open the full database." submitLabel="Add row" onSubmit={() => add(title || "Untitled")}><Field label="Name"><Input aria-label="Name" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} /></Field></FormDialog>;
}

export function InlineDatabaseIntro({ onOpen }: { onOpen: () => void }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary" size="sm"><Database /> Inline database <ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={onOpen}>Insert at the cursor</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
}

