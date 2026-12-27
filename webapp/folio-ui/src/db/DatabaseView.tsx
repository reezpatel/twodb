import { AskDialog, newId, TextDialog, useSettled, useToasts } from "@twodb/app-kit";
import {
  Alert, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Dialog, DialogContent, DialogHeader, DialogTitle, IconButton, Input, Row, Rows, Stack, Text, ViewTabs,
} from "@twodb/blocks";
import { ArrowLeft, ArrowRight, ChevronDown, Code, Copy, FileDown, LayoutTemplate, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Cell, Filter, ViewInfo } from "../api/folio.ts";
import { kindOf, isWords, likeOf } from "../lib/cells.ts";
import { both, one } from "../lib/filters.ts";
import { between } from "../lib/order.ts";
import { put, nameOf as pageName } from "../lib/tree.ts";
import { freeName, newKind, problemOf, viewKind, VIEWS, type ViewName } from "../lib/views.ts";
import { useFolio } from "../parts/context.tsx";
import { useExport } from "../parts/ExportDialog.tsx";
import { BoardView } from "./BoardView.tsx";
import { CalendarView } from "./CalendarView.tsx";
import { groupBy } from "./columns.tsx";
import { filterCells, useDb } from "./context.tsx";
import { VIEW_ICONS, viewIcon } from "./icons.tsx";
import { GalleryView, ListView } from "./ListView.tsx";
import { FilterPanel, GroupPanel, PropertiesPanel, SortPanel } from "./panels.tsx";
import { DeletedRows, useRowActions } from "./rows.tsx";
import { TableView } from "./TableView.tsx";

export interface ViewProps {
  view: ViewInfo;
  /** That of the view and what is searched for. */
  filter: Filter | null;
  /** What a new row has so that it fits. */
  cells: Record<string, Cell>;
  opened?: string;
  onOpen: (row: string) => void;
  /** In a text. */
  inside?: boolean;
}
export interface DatabaseViewProps {
  /** The view to show. Otherwise the first one. */
  view?: string;
  onView: (id: string) => void;
  opened?: string;
  onOpen: (row: string) => void;
  inside?: boolean;
  readOnly?: boolean;
}
/** A database in one of its views, with everything to change it. */
export function DatabaseView({ view: wanted, onView, opened, onOpen, inside }: DatabaseViewProps) {
  const { views, columns, info, ask, isHome, id } = useDb();
  const { me, openPage } = useFolio();
  const exportIt = useExport();
  const act = useRowActions();
  const view = views.find((v) => v.id === wanted) ?? views[0]!;
  const [typed, setTyped] = useState("");
  const [searching, setSearching] = useState(false);
  const [trash, setTrash] = useState(false);
  const [templates, setTemplates] = useState(false);
  const words = useSettled(typed.trim(), 250);
  const table = useRef<{ add: (from?: string) => void }>(null);
  const search = useMemo((): Filter | null => (words ? { Any: columns.filter((c) => isWords(likeOf(c)) && kindOf(c.settings) !== "Rollup").slice(0, 30).map((c) => one(c.id, "contains", { Fixed: { Text: words } })) } : null), [words, columns]);
  const filter = useMemo(() => both(view.filter, search), [view.filter, search]);
  const cells = useMemo(() => filterCells(view.filter, columns, me.user), [view.filter, columns, me.user]);
  const kind = viewKind(view.kind);
  const problem = problemOf(view, columns);
  const add = (from?: string) => {
    if (kind === "Table" && !problem && table.current) return table.current.add(from);
    // What the view shows only comes with a value, such as a day, so it is opened to be filled in.
    const { id, saved } = act.add(undefined, cells, "end", from);
    void saved.then((ok) => ok && onOpen(id));
  };
  const props = { view, filter, cells, opened, onOpen, inside };
  return (
    <Stack grow={!inside} fill={!inside} role="group" aria-label={`Database ${pageName(info.page)}`}>
      <ViewTabs
        label="Views"
        active={view.id}
        onPick={onView}
        tabs={views.map((v) => ({ id: v.id, name: v.name, icon: viewIcon(v.kind) }))}
        after={<><ViewMenu view={view} onView={onView} /><NewView onView={onView} /></>}
        actions={
          <>
            {searching || typed ? (
              <Input size="compact" span="sm" aria-label="Search in this database" placeholder="Search" autoFocus value={typed} startIcon={<Search />} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setTyped(""), setSearching(false))} endIcon={<IconButton label="End the search" size="sm" onClick={() => (setTyped(""), setSearching(false))}><X /></IconButton>} />
            ) : (
              <IconButton label="Search in this database" onClick={() => setSearching(true)}><Search /></IconButton>
            )}
            <FilterPanel view={view} />
            {kind === "Calendar" ? null : <SortPanel view={view} />}
            {kind === "Calendar" || kind === "Gallery" ? null : <GroupPanel view={view} />}
            <PropertiesPanel view={view} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild><IconButton label="More of this database"><MoreHorizontal /></IconButton></DropdownMenuTrigger>
              <DropdownMenuContent align="end" collisionPadding={8}>
                <DropdownMenuItem onSelect={() => setTemplates(true)}><LayoutTemplate /> Templates for rows</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => ask({ is: "deleted" })}><Trash2 /> Deleted properties</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTrash(true)}><Trash2 /> Deleted rows</DropdownMenuItem>
                {isHome ? null : <DropdownMenuItem onSelect={() => ask({ is: "sql" })}><Code /> Name in SQL</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => exportIt({ page: info.page, name: isHome ? "All pages" : undefined, database: id, view: view.id })}><FileDown /> Export</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Stack direction="row" gap="none">
              <Button size="compact" onClick={() => add()}><Plus /> New</Button>
              {info.templates.length ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><IconButton label="New from a template" size="md"><ChevronDown /></IconButton></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" collisionPadding={8}>
                    <DropdownMenuLabel>New from</DropdownMenuLabel>
                    {info.templates.map((t) => <DropdownMenuItem key={t.id} onSelect={() => add(t.id)}><LayoutTemplate /> {pageName(t)}</DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </Stack>
          </>
        }
      />
      {problem ? (
        <Stack padding="md" gap="sm">
          <Alert tone="info">{problem}</Alert>
          <Text variant="muted">{kind === "Board" ? "It is under “Group”." : "It is under “Properties”."}</Text>
        </Stack>
      ) : kind === "Table" ? <TableView key={view.id} ref={table} {...props} />
        : kind === "Board" ? <BoardView key={view.id} {...props} />
        : kind === "Calendar" ? <CalendarView key={view.id} {...props} />
        : kind === "List" ? <ListView key={view.id} {...props} />
        : <GalleryView key={view.id} {...props} />}
      {trash ? <DeletedRows onClose={() => setTrash(false)} /> : null}
      {templates ? <Templates onClose={() => setTemplates(false)} onOpen={openPage} /> : null}
    </Stack>
  );
}
function Templates({ onClose, onOpen }: { onClose: () => void; onOpen: (page: string) => void }) {
  const { info } = useDb();
  const act = useRowActions();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader><DialogTitle>Templates for rows</DialogTitle></DialogHeader>
        <Text variant="hint">A new row gets the text and the values of its template. In its title and text, {"{{today}}"} becomes the day and {"{{me}}"} your name.</Text>
        {info.templates.length ? (
          <Rows>
            {info.templates.map((t) => (
              <Row key={t.id} title={pageName(t)} actions={<><Button size="compact" variant="secondary" aria-label={`Edit ${pageName(t)}`} onClick={() => onOpen(t.id)}>Edit</Button><IconButton label={`Delete ${pageName(t)}`} onClick={() => void act.trash([t.id])}><Trash2 /></IconButton></>} />
            ))}
          </Rows>
        ) : <Text variant="muted">There is no template yet. Make one for rows that begin with the same text or values.</Text>}
        <Stack direction="row"><Button size="compact" variant="secondary" onClick={() => void act.template().then((id) => id && onOpen(id))}><Plus /> New template</Button></Stack>
      </DialogContent>
    </Dialog>
  );
}
function NewView({ onView }: { onView: (id: string) => void }) {
  const { host } = useFolio();
  const { id, views, columns, tried, again, ask } = useDb();
  const { toast } = useToasts();
  const make = (name: ViewName) => {
    const k = newKind(name, columns);
    if ("missing" in k) {
      toast(k.missing);
      return ask({ is: "add", kind: k.column, done: (c) => void save(name, name === "Board" ? { kind: "Board", group: c.id } : { kind: { Calendar: { from: c.id, to: null } } }, [...columns, c]) });
    }
    void save(name, k, columns);
  };
  const save = (name: ViewName, k: { kind: ViewInfo["kind"]; group?: string }, all: typeof columns) =>
    tried(async () => {
      const by = all.find((c) => c.id === k.group);
      const view: ViewInfo = { id: newId<"View">(), name: freeName(name, views.map((v) => v.name)), kind: k.kind, filter: null, sort: [], group: by ? groupBy(by) : null, columns: [], place: between(views.at(-1)?.place) };
      await host.call("folio.view.save", { database: id, view });
      await again();
      onView(view.id);
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label="New view"><Plus /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8}>
        <DropdownMenuLabel>New view</DropdownMenuLabel>
        {VIEWS.map((v) => <DropdownMenuItem key={v} onSelect={() => make(v)}>{VIEW_ICONS[v]} {v}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function ViewMenu({ view, onView }: { view: ViewInfo; onView: (id: string) => void }) {
  const { host, pages } = useFolio();
  const { id, views, setView, tried, again } = useDb();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const i = views.findIndex((v) => v.id === view.id);
  const step = (by: -1 | 1) => {
    const places = put(views, view.id, by < 0 ? views[i - 1]!.id : views[i + 2]?.id);
    for (const [v, place] of places) setView(v, { place });
  };
  const copy = () =>
    void tried(async () => {
      const next: ViewInfo = { ...view, id: newId<"View">(), name: freeName(view.name, views.map((v) => v.name)), place: between(view.place, views[i + 1]?.place) };
      await host.call("folio.view.save", { database: id, view: next });
      await again();
      onView(next.id);
    });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label={`Options of the view ${view.name}`}><ChevronDown /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="start" collisionPadding={8}>
          <DropdownMenuItem onSelect={() => setRenaming(true)}><Pencil /> Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={copy}><Copy /> Make a copy</DropdownMenuItem>
          <DropdownMenuItem disabled={!i} onSelect={() => step(-1)}><ArrowLeft /> Move left</DropdownMenuItem>
          <DropdownMenuItem disabled={i === views.length - 1} onSelect={() => step(1)}><ArrowRight /> Move right</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={views.length === 1} onSelect={() => setDeleting(true)}><Trash2 /> Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming ? <TextDialog title="Rename the view" label="Name" submit="Rename" start={view.name} areas={["database"]} run={async (name) => { setView(view.id, { name }); await pages.tables.viewsOf(id).flush(); }} onClose={() => setRenaming(false)} /> : null}
      {deleting ? (
        <AskDialog title={`Delete the view “${view.name}”?`} submit="Delete" areas={["database"]} run={() => (pages.tables.viewsOf(id).forget(view.id), host.call("folio.view.delete", { id: view.id }))} leave={() => onView(views.find((v) => v.id !== view.id)!.id)} done="The view was deleted." onClose={() => setDeleting(false)}>
          The rows stay. Everybody in this workspace has the same views, and this cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
