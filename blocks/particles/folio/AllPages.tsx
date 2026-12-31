import { ArrowUpDown, FileStack, Filter, Maximize2, Search, X } from "lucide-react";
import { useMemo } from "react";
import { Alert, DataGrid, EmptyState, IconButton, Input, Stack, Text, TextValue, Toolbar, ViewTabs, type GridColumn, type GridLine } from "../../src";
import { flatten, type ScreenProps } from "./types";
import { pages, projects, root, type PageItem } from "./mock";

interface AllPage extends PageItem {
  path: string;
  edited: string;
  favourite: boolean;
}

const records: AllPage[] = [
  ...flatten(pages).filter((page) => page.kind !== "database" && !page.id.startsWith("row-")).map((page) => ({ ...page, path: page.id === "product" || page.id === "company" ? "Top level" : page.id === "launch-brief" || page.id === "meeting-notes" || page.id === "research" ? "Product" : "Company", edited: page.id === "launch-brief" ? "12 min ago" : page.id === "meeting-notes" ? "Yesterday" : "3 days ago", favourite: page.id === "launch-brief" })),
  ...projects.map((project) => ({ id: `row-${project.id}`, title: project.title, icon: project.icon, path: "Projects", edited: project.updated, favourite: false })),
];
const columns: GridColumn[] = [
  { id: "title", name: "Page", width: 280 },
  { id: "path", name: "Location", width: 180 },
  { id: "kind", name: "Type", width: 120 },
  { id: "edited", name: "Last edited", width: 150, sorted: "down" },
  { id: "template", name: "Template", width: 120 },
  { id: "favourite", name: "Favourite", width: 120 },
];

export function AllPagesScreen(props: ScreenProps) {
  const q = props.query.get("q")?.toLowerCase() ?? "";
  const type = props.query.get("type");
  const selected = props.query.get("page");
  const rows = useMemo(() => records.filter((page) => (!q || `${page.title} ${page.path}`.toLowerCase().includes(q)) && (!type || (type === "template" ? page.template : type === "record" ? page.id.startsWith("row-") : !page.id.startsWith("row-")))), [q, type]);
  const lines: GridLine<AllPage>[] = rows.map((page) => ({ kind: "row", key: page.id, row: page }));
  const open = (id: string) => props.go(id.startsWith("row-") ? `${root}/p/${id}` : flatten(pages).find((page) => page.id === id)?.kind === "database" ? `${root}/db/${id}` : `${root}/p/${id}`);
  const page = records.find((item) => item.id === selected);
  return <Stack grow fill>
    <Stack direction="row" align="center" gap="md" padding="md"><span aria-hidden className="typ-heading-1">🗂️</span><Stack gap="xs"><Text as="h1" variant="heading">All pages</Text><Text variant="muted">Every page in this section, with properties from its linked space</Text></Stack></Stack>
    <ViewTabs label="All pages views" tabs={[{ id: "all", name: "Everything", icon: <FileStack /> }]} active="all" onPick={() => {}} />
    <Toolbar label="Find in all pages" wrap><Input aria-label="Search all pages" size="compact" span="sm" startIcon={<Search />} placeholder="Find a page…" value={props.query.get("q") ?? ""} onChange={(event) => props.setQuery({ q: event.target.value || null })} />{["page", "record", "template"].map((value) => <button key={value} type="button" aria-pressed={type === value} className="typ-chip rounded-full border border-outline px-2.5 py-1 aria-pressed:bg-ink aria-pressed:typ-inverse" onClick={() => props.setQuery({ type: type === value ? null : value })}>{value === "page" ? "Pages" : value === "record" ? "Database records" : "Templates"}</button>)}<IconButton label="Sort pages" onClick={() => props.toast("Sorting is mocked in this preview.", "info")}><ArrowUpDown /></IconButton><IconButton label="More filters" onClick={() => props.toast("Property filters are mocked in this preview.", "info")}><Filter /></IconButton></Toolbar>
    {props.state === "error" ? <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => props.go(`${root}/all`) }}>The page index could not be loaded.</Alert></Stack> : props.state === "loading" ? <Stack padding="lg"><Text variant="muted">Loading all pages…</Text></Stack> : !rows.length ? <EmptyState size="fill" icon={<Search />} title="No matching pages" description="Try another title or clear the type filter." action={<button type="button" className="typ-body underline" onClick={() => props.setQuery({ q: null, type: null })}>Clear filters</button>} /> : <div className="flex min-h-0 flex-1"><div className="flex min-w-0 flex-1 flex-col"><DataGrid<AllPage> label="All pages in this section" columns={columns} lines={lines} total={rows.length} cell={(row, column) => column === "title" ? <TextValue>{row.icon} {row.title}</TextValue> : column === "path" ? <TextValue>{row.path}</TextValue> : column === "kind" ? <TextValue tone="quiet">{row.id.startsWith("row-") ? "Record" : "Page"}</TextValue> : column === "template" ? <TextValue tone={row.template ? "normal" : "quiet"}>{row.template ? "Template" : "—"}</TextValue> : column === "favourite" ? <TextValue tone={row.favourite ? "normal" : "quiet"}>{row.favourite ? "★ Favourite" : "—"}</TextValue> : <TextValue tone="quiet">{row.edited}</TextValue>} nameOf={(row) => row.title} textOf={(row, column) => column === "title" ? row.title : column === "path" ? row.path : column === "edited" ? row.edited : ""} onOpen={(row) => props.setQuery({ page: row.id })} opened={(row) => row.id === selected} totals={{ title: `${rows.length} pages` }} /></div>{page ? <aside aria-label="Selected page properties" className="hidden w-72 shrink-0 flex-col border-l border-outline lg:flex"><Toolbar label="Selected page"><Text type="body-bold">Page details</Text><IconButton label="Close page details" onClick={() => props.setQuery({ page: null })}><X /></IconButton></Toolbar><Stack padding="lg" gap="md"><Text as="h2" variant="subheading">{page.icon} {page.title}</Text>{[["Location", page.path], ["Type", page.id.startsWith("row-") ? "Database record" : "Page"], ["Last edited", page.edited], ["Template", page.template ? "Yes" : "No"]].map(([label, value]) => <Stack key={label} gap="xs"><Text variant="hint">{label}</Text><Text>{value}</Text></Stack>)}<button type="button" className="typ-body-bold flex items-center gap-2 rounded-sm border border-outline px-3 py-2" onClick={() => open(page.id)}><Maximize2 className="size-4" /> Open page</button></Stack></aside> : null}</div>}
  </Stack>;
}

