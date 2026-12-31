import { ArrowDownUp, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Columns3, Ellipsis, ExternalLink, Filter, Image, LayoutList, Maximize2, Plus, Search, Settings2, Table2, X } from "lucide-react";
import { useMemo } from "react";
import { Alert, Avatar, Button, Chip, DataGrid, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, Input, MonthGrid, PeopleValues, Spacer, SplitView, Stack, TagValues, Text, TextValue, Toolbar, ViewTabs, TaskBoard, type GridColumn, type GridLine, type MonthDay, type TaskBoardColumn } from "../../src";
import { areaColor, projects, root, statusColor, type Project } from "./mock";
import type { ScreenProps } from "./types";

export type ViewName = "table" | "board" | "calendar" | "list" | "gallery";
const views = [
  { id: "table", name: "All projects", icon: <Table2 /> },
  { id: "board", name: "By status", icon: <Columns3 /> },
  { id: "calendar", name: "Timeline", icon: <CalendarDays /> },
  { id: "list", name: "Compact", icon: <LayoutList /> },
  { id: "gallery", name: "Gallery", icon: <Image /> },
];
const columns: GridColumn[] = [
  { id: "title", name: "Project", width: 230 },
  { id: "status", name: "Status", width: 136 },
  { id: "area", name: "Area", width: 136 },
  { id: "owner", name: "Owner", width: 174 },
  { id: "due", name: "Due date", width: 122, sorted: "up" },
  { id: "progress", name: "Progress", width: 104, align: "end" },
  { id: "budget", name: "Budget", width: 116, align: "end" },
];

function day(value: string) {
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
}

export function DatabaseScreen(props: ScreenProps & { database?: string; view?: ViewName }) {
  const { state, query, go, openDialog, database = "projects", view = "table" } = props;
  const opened = query.get("row");
  const searching = query.get("search") === "on";
  const q = query.get("q")?.toLowerCase() ?? "";
  const filter = query.get("filter");
  const group = query.get("group");
  const hidden = (query.get("hide") ?? "").split(",");
  const shown = columns.filter((column) => !hidden.includes(column.id));
  const rows = useMemo(() => projects.filter((project) => (!q || `${project.title} ${project.description} ${project.owner}`.toLowerCase().includes(q)) && (!filter || project.status === filter)), [q, filter]);
  const lines: GridLine<Project>[] = rows.map((project) => ({ kind: "row", key: project.id, row: project }));
  if (!state && !q && !filter) lines.push({ kind: "add", key: "add", label: "New project" });
  const title = database === "all" ? "All pages" : database === "research" ? "Research repository" : "Projects";
  const isResearch = database === "research";

  let body;
  if (state === "loading") body = <Stack padding="lg"><Text variant="muted">Loading rows…</Text></Stack>;
  else if (state === "error") body = <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => go(`${root}/db/${database}`) }}>The database could not be read. Check your connection and try again.</Alert></Stack>;
  else if (state === "empty" || isResearch) body = <EmptyState size="fill" icon={<Table2 />} title={isResearch ? "Build your research repository" : "No projects yet"} description={isResearch ? "Add a record for an interview, a usability session or another piece of customer evidence." : "Create the first project. You can add properties and other views at any time."} action={<Button onClick={() => openDialog("new-row")}><Plus /> New row</Button>} />;
  else if (!rows.length) body = <EmptyState size="fill" icon={<Search />} title="No matching projects" description="Try another search, or clear the status filter to see every project." action={<Button variant="secondary" onClick={() => props.setQuery({ q: null, filter: null })}>Clear filters</Button>} />;
  else if (view === "board") body = <BoardView rows={rows} onOpen={(id) => props.setQuery({ row: id })} onAdd={() => openDialog("new-row")} />;
  else if (view === "calendar") body = <CalendarView rows={rows} onOpen={(id) => props.setQuery({ row: id })} />;
  else if (view === "list") body = <ListView rows={rows} onOpen={(id) => props.setQuery({ row: id })} />;
  else if (view === "gallery") body = <GalleryView rows={rows} onOpen={(id) => props.setQuery({ row: id })} />;
  else body = <DataGrid<Project>
    label="Projects"
    columns={shown}
    lines={group ? rows.length ? [{ kind: "group", key: "group", label: group === "area" ? "Product & Design" : "Active projects", count: String(rows.length), open: true }, ...lines] : [] : lines}
    total={rows.length}
    cell={(row, column) => <Cell row={row} column={column} />}
    nameOf={(row) => row.title}
    textOf={(row, column) => String(column === "owner" ? row.owner : column === "status" ? row.status : column === "area" ? row.area : column === "due" ? day(row.due) : column === "budget" ? row.budget : column === "progress" ? `${row.progress}%` : row.title)}
    onOpen={(row) => props.setQuery({ row: row.id })}
    opened={(row) => row.id === opened}
    onAdd={() => { openDialog("new-row"); return undefined; }}
    addColumn={<IconButton label="Add a property" onClick={() => openDialog("property")}><Plus /></IconButton>}
    totals={{ title: `${rows.length} projects`, budget: rows.reduce((sum, row) => sum + row.budget, 0).toLocaleString("en", { style: "currency", currency: "USD", maximumFractionDigits: 0 }), progress: `${Math.round(rows.reduce((sum, row) => sum + row.progress, 0) / rows.length)}%` }}
  />;

  return <SplitView width="rest" list={<Stack grow fill>
    <Stack direction="row" align="center" gap="md" padding="md" className="shrink-0">
      <span aria-hidden className="typ-heading-1 leading-none">{database === "all" ? "🗂️" : isResearch ? "🔎" : "◫"}</span>
      <Stack gap="xs"><Text as="h1" variant="heading">{title}</Text><Text variant="muted">{database === "all" ? "Every page and its properties in this space" : isResearch ? "Evidence that keeps product decisions grounded" : "Plan the work, keep the context, see what is moving"}</Text></Stack>
    </Stack>
    <ViewTabs label="Database views" tabs={isResearch ? [{ id: "table", name: "All research", icon: <Table2 /> }] : views} active={view} onPick={(id) => go(`${root}/db/${database}/${id}${query.size ? `?${query}` : ""}`)} after={<IconButton label="Add a view" size="sm" onClick={() => openDialog("view")}><Plus /></IconButton>} actions={<>
      <IconButton label="Search this database" active={searching} onClick={() => props.setQuery({ search: searching ? null : "on", q: searching ? null : query.get("q") })}><Search /></IconButton>
      <FilterMenu filter={filter} setQuery={props.setQuery} />
      <DropdownMenu><DropdownMenuTrigger asChild><Button size="compact" variant="quiet"><ArrowDownUp /> Sort{query.has("sort") ? <Chip readOnly size="xs">1</Chip> : null}</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>Sort projects</DropdownMenuLabel><DropdownMenuItem onSelect={() => props.setQuery({ sort: "due" })}>Due date · earliest first</DropdownMenuItem><DropdownMenuItem onSelect={() => props.setQuery({ sort: "progress" })}>Progress · highest first</DropdownMenuItem><DropdownMenuItem onSelect={() => props.setQuery({ sort: "edited" })}>Last edited · newest first</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <DropdownMenu><DropdownMenuTrigger asChild><Button size="compact" variant="quiet"><Settings2 /> Properties</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>Visible in this view</DropdownMenuLabel>{columns.slice(1).map((column) => <DropdownMenuCheckboxItem key={column.id} checked={!hidden.includes(column.id)} onCheckedChange={() => props.setQuery({ hide: hidden.includes(column.id) ? hidden.filter((id) => id !== column.id).join(",") || null : [...hidden, column.id].join(",") })}>{column.name}</DropdownMenuCheckboxItem>)}<DropdownMenuSeparator /><DropdownMenuItem onSelect={() => openDialog("property")}><Plus /> New property</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="More database actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => openDialog("templates")}>Templates for rows</DropdownMenuItem><DropdownMenuItem onSelect={() => openDialog("deleted-properties")}>Deleted properties</DropdownMenuItem><DropdownMenuItem onSelect={() => openDialog("deleted-rows")}>Deleted rows</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => openDialog("sql")}>Name in SQL</DropdownMenuItem><DropdownMenuItem onSelect={() => openDialog("export")}>Export</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    </>} />
    {searching || q || filter || query.has("sort") || query.has("group") ? <Toolbar label="Active database controls" wrap>
      {searching || q ? <Input aria-label="Search projects" autoFocus size="compact" span="sm" startIcon={<Search />} placeholder="Search projects…" value={query.get("q") ?? ""} onChange={(event) => props.setQuery({ q: event.target.value || null })} endIcon={<IconButton label="Close search" size="sm" onClick={() => props.setQuery({ q: null, search: null })}><X /></IconButton>} /> : null}
      {filter ? <Chip size="sm" tone="info" onRemove={() => props.setQuery({ filter: null })}>Status: {filter}</Chip> : null}
      {query.has("sort") ? <Chip size="sm" onRemove={() => props.setQuery({ sort: null })}>Due date ↑</Chip> : null}
      <DropdownMenu><DropdownMenuTrigger asChild><Button size="compact" variant="quiet">Group: {group ?? "none"}<ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={() => props.setQuery({ group: null })}>No grouping</DropdownMenuItem><DropdownMenuItem onSelect={() => props.setQuery({ group: "status" })}>Status</DropdownMenuItem><DropdownMenuItem onSelect={() => props.setQuery({ group: "area" })}>Area</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <Spacer /><Text variant="caption">{rows.length} of {projects.length} projects</Text>
    </Toolbar> : null}
    {state === "conflict" ? <Alert tone="warning" layout="banner" icon title="This row changed elsewhere">Your value was not overwritten. Open the row to compare both versions.</Alert> : null}
    {body}
  </Stack>} detail={opened ? <RowDetail {...props} id={opened} /> : undefined} />;
}

function Cell({ row, column }: { row: Project; column: string }) {
  if (column === "status") return <TagValues tags={[{ id: row.status, name: row.status, color: statusColor[row.status] }]} />;
  if (column === "area") return <TagValues tags={[{ id: row.area, name: row.area, color: areaColor[row.area] }]} />;
  if (column === "owner") return <PeopleValues names={[row.owner]} />;
  if (column === "due") return <TextValue>{day(row.due)}</TextValue>;
  if (column === "progress") return <TextValue tone="number">{row.progress}%</TextValue>;
  if (column === "budget") return <TextValue tone="number">${row.budget.toLocaleString("en")}</TextValue>;
  return <TextValue>{row.icon} {row.title}</TextValue>;
}

function FilterMenu({ filter, setQuery }: { filter: string | null; setQuery: ScreenProps["setQuery"] }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button size="compact" variant="quiet"><Filter /> Filter{filter ? <Chip readOnly size="xs" tone="info">1</Chip> : null}</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>Status is</DropdownMenuLabel>{Object.keys(statusColor).map((status) => <DropdownMenuCheckboxItem key={status} checked={filter === status} onCheckedChange={() => setQuery({ filter: filter === status ? null : status })}>{status}</DropdownMenuCheckboxItem>)}<DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setQuery({ filter: null })}>Clear filter</DropdownMenuItem><DropdownMenuItem onSelect={() => setQuery({ filter: "In progress" })}><Plus /> Add filter group</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
}

function BoardView({ rows, onOpen, onAdd }: { rows: Project[]; onOpen: (id: string) => void; onAdd: () => void }) {
  const statuses: Project["status"][] = ["Planned", "In progress", "Review", "Complete"];
  const columns: TaskBoardColumn[] = statuses.map((status) => ({ id: status, title: status, tone: status === "Complete" ? "success" : status === "In progress" ? "info" : status === "Review" ? "warning" : "neutral", done: status === "Complete", tasks: rows.filter((row) => row.status === status).map((row) => ({ id: row.id, title: `${row.icon} ${row.title}`, description: row.description, labels: [{ name: row.area, tone: row.area === "Design" ? "info" : row.area === "Engineering" ? "success" : "neutral" }], assignees: [{ name: row.owner }], dueDate: day(row.due), size: `${row.progress}%`, priority: row.priority.toLowerCase() as "high" | "medium" | "low" })) }));
  return <Stack grow fill scroll="y" padding="sm"><TaskBoard label="Projects by status" columns={columns} onTaskOpen={(task) => onOpen(String(task.id))} onAddTask={onAdd} onTaskMove={() => {}} searchPlaceholder="Find a project…" /></Stack>;
}

function CalendarView({ rows, onOpen }: { rows: Project[]; onOpen: (id: string) => void }) {
  const days: MonthDay[] = useMemo(() => {
    const first = new Date("2027-03-01T12:00:00Z");
    const monday = new Date(first); monday.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => {
      const date = new Date(monday); date.setUTCDate(monday.getUTCDate() + i);
      const id = date.toISOString().slice(0, 10);
      return { id, name: new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" }).format(date), weekday: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(date), number: String(date.getUTCDate()), outside: date.getUTCMonth() !== 2, events: rows.filter((row) => row.due === id).map((row) => ({ id: row.id, title: `${row.icon} ${row.title}`, color: statusColor[row.status] })) };
    });
  }, [rows]);
  return <Stack grow fill><Toolbar label="Calendar month"><Button variant="outline" size="compact"><ChevronLeft /></Button><Button variant="outline" size="compact"><ChevronRight /></Button><Text type="body-bold">March 2027</Text><Button size="compact" variant="quiet">Today</Button></Toolbar><MonthGrid days={days} onOpen={onOpen} onDay={() => {}} nouns={["project", "projects"]} /></Stack>;
}

function ListView({ rows, onOpen }: { rows: Project[]; onOpen: (id: string) => void }) {
  return <Stack grow scroll="y" padding="md" gap="lg">{(["In progress", "Review", "Planned", "Complete"] as const).map((status) => { const some = rows.filter((row) => row.status === status); return some.length ? <Stack gap="xs" key={status}><Stack direction="row" align="center" gap="sm"><Chip readOnly size="sm" tone={status === "Complete" ? "success" : status === "Review" ? "warning" : status === "In progress" ? "info" : "neutral"} dot>{status}</Chip><Text variant="caption">{some.length}</Text></Stack><Stack divider="top">{some.map((row) => <button type="button" key={row.id} className="group grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-outline px-2 py-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => onOpen(row.id)}><Stack gap="xs"><Text type="body-bold">{row.icon} {row.title}</Text><Text variant="caption" className="line-clamp-1">{row.description}</Text></Stack><Stack direction="row" align="center" gap="sm"><Text variant="caption" className="hidden sm:block">{day(row.due)}</Text><Avatar size="sm" name={row.owner} /><ChevronRight className="size-4" /></Stack></button>)}</Stack></Stack> : null; })}</Stack>;
}

function GalleryView({ rows, onOpen }: { rows: Project[]; onOpen: (id: string) => void }) {
  const art = ["from-indigo-200 via-sky-100 to-amber-100", "from-rose-200 via-orange-100 to-stone-100", "from-emerald-200 via-teal-100 to-sky-100", "from-violet-200 via-fuchsia-100 to-rose-100"];
  return <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] content-start gap-4 overflow-y-auto p-4">{rows.map((row, index) => <button type="button" key={row.id} className="group overflow-hidden rounded-lg border border-outline bg-card text-left outline-none transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => onOpen(row.id)}><div className={`relative flex h-32 items-center justify-center overflow-hidden bg-gradient-to-br ${art[index % art.length]}`}><span aria-hidden className="typ-heading-1 drop-shadow-sm transition-transform group-hover:scale-105">{row.icon}</span><span className="typ-caption-strong absolute top-2 right-2 rounded-full bg-paper/85 px-2 py-0.5">{row.progress}%</span></div><Stack gap="sm" padding="md"><Text type="body-bold">{row.title}</Text><Text variant="caption" className="line-clamp-2">{row.description}</Text><Stack direction="row" align="center" gap="sm"><TagValues tags={[{ id: row.status, name: row.status, color: statusColor[row.status] }]} /><Spacer /><Avatar size="xs" name={row.owner} /></Stack></Stack></button>)}</div>;
}

function RowDetail(props: ScreenProps & { id: string }) {
  const row = projects.find((project) => project.id === props.id);
  if (!row) return <EmptyState size="fill" title="This row is not here" description="It may have been deleted while the database was open." />;
  return <Stack grow fill role="region" aria-label={`Open project: ${row.title}`}>
    <Toolbar label="Row actions"><IconButton label="Close row" size="lg" onClick={() => props.setQuery({ row: null })}><X /></IconButton><Chip readOnly size="sm" tone="info" dot>{row.status}</Chip><Spacer /><IconButton label="Open row as a full page" onClick={() => props.go(`${root}/p/row-${row.id}`)}><Maximize2 /></IconButton><IconButton label="Open row in a new tab" onClick={() => props.toast("The row would open in a new browser tab.", "info")}><ExternalLink /></IconButton></Toolbar>
    <Stack grow fill scroll="y">
      <Stack padding="lg" gap="md" divider="bottom"><Stack direction="row" align="center" gap="md"><span aria-hidden className="typ-heading-1">{row.icon}</span><Stack gap="xs"><Text as="h2" variant="heading">{row.title}</Text><Text variant="caption">Updated {row.updated}</Text></Stack></Stack><Text>{row.description}</Text></Stack>
      <Stack padding="md" gap="none">{([
        ["Status", row.status], ["Area", row.area], ["Owner", row.owner], ["Due date", day(row.due)], ["Priority", row.priority], ["Progress", `${row.progress}%`], ["Budget", `$${row.budget.toLocaleString("en")}`],
      ] as const).map(([label, value]) => <button key={label} type="button" className="grid min-h-11 grid-cols-[110px_minmax(0,1fr)] items-center gap-3 rounded-sm px-2 text-left hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => props.toast(`${label} was selected. Editing is mocked in this particle.`, "info")}><Text variant="muted">{label}</Text><Text>{value}</Text></button>)}</Stack>
      <Stack padding="lg" gap="sm"><Button variant="secondary" width="fit" onClick={() => props.go(`${root}/p/row-${row.id}`)}>Open notes and decisions <Maximize2 /></Button></Stack>
    </Stack>
  </Stack>;
}

