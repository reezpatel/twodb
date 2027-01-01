import { ChevronDown, CircleHelp, Database, FileStack, LayoutTemplate, Loader, MoreHorizontal, Plus, Search, Star, Table2, Trash2, TriangleAlert, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Banner, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Field, FormDialog, IconButton, Input, PageIcon, Select, SidebarShell, SidebarTree, Text, useLargeViewport, type BreadcrumbItem, type SidebarSectionData, type TreeRow } from "@twodb/blocks";
import { useFirstKey, useKeys, useToasts, type Space } from "@twodb/app-kit";
import { useLocation, useNavigate } from "react-router";
import { dropped, nameOf, stepped, type PageId } from "../lib/tree.ts";
import type { OpenPage } from "../lib/pages.ts";
import { useFolio } from "../parts/context.tsx";
import { FindPage } from "../Search.tsx";
import { useNewDatabase } from "../db/DatabaseScreen.tsx";
import { Help } from "../parts/Help.tsx";
import { PageMenu } from "../parts/PageMenu.tsx";
import { SaveState } from "../Shell.tsx";
import type { FolioSection, useSections } from "./sections.ts";
import { FolioHubNavigation } from "./navigation.tsx";

interface Props {
  sections: FolioSection[];
  active: FolioSection | null;
  spaces: Space[];
  navigation: ReturnType<typeof useSections>;
  bar?: ReactNode;
  children: ReactNode;
}

/** One sidebar, with only the active space's real tree and actions. */
export function FolioFrame(props: Props) {
  return <FolioHubNavigation>{(sectionGo) => <Frame sectionGo={sectionGo} {...props} />}</FolioHubNavigation>;
}

function Frame({ sections, active, spaces, navigation, bar, children, sectionGo }: Props & { sectionGo: Parameters<typeof FolioHubNavigation>[0]["children"] extends (go: infer G) => unknown ? G : never }) {
  const { tree, favorites, actions, go, state, pages, addressOf, openPage } = useFolio();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { runLast } = useToasts();
  const [finding, setFinding] = useState(false);
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingDatabase, setAddingDatabase] = useState(false);
  const [renaming, setRenaming] = useState<FolioSection>();
  const [deleting, setDeleting] = useState<FolioSection>();
  const [menu, setMenu] = useState<string>();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { pathname } = useLocation();
  const id = pathname.includes("/p/") ? pathname.split("/p/")[1]?.split("/")[0] as PageId | undefined : undefined;
  const history = pathname.endsWith("/history");
  const open = usePage(id);
  const page = id ? tree.byId.get(id) ?? open?.page : undefined;
  const title = page ? nameOf(page) : pathname.endsWith("/all") ? "All pages" : pathname.endsWith("/search") ? "Search" : pathname.endsWith("/trash") ? "Trash" : active?.name ?? "Folio";
  useEffect(() => { document.title = `${title} · Folio`; }, [title]);
  const create = useCallback(() => { if (!actions) return; void actions.create(null).then((p) => p && go(`/p/${p.id}`, { state: { fresh: true } })); }, [actions, go]);
  const newDatabase = useNewDatabase();
  const createDatabase = useCallback(() => { void newDatabase(null).then((p) => p && go(`/p/${p.id}`, { state: { fresh: true } })); }, [newDatabase, go]);
  useFirstKey();
  useKeys({ c: create, "g a": () => go("/all"), "g t": () => go("/trash"), "/": () => setFinding(true), "?": () => setHelp(true), z: runLast });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.key.toLowerCase() !== "k" || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      if (!document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]")) setFinding(true);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const wayTo = id ? tree.path(id).map((p) => p.id).join(" ") : "";
  useEffect(() => {
    if (wayTo) setExpanded((all) => new Set([...all, ...wayTo.split(" ")]));
  }, [wayTo]);
  const toggle = useCallback((page: PageId) => setExpanded((all) => {
    const copy = new Set(all);
    if (!copy.delete(page)) copy.add(page);
    return copy;
  }), []);
  const row = useCallback((page: (typeof tree.pages)[number], depth: number, hasChildren: boolean, list: string): TreeRow => ({
    id: page.id,
    label: nameOf(page),
    depth,
    hasChildren,
    expanded: expanded.has(page.id),
    icon: page.kind === "database" && !page.icon ? <Table2 /> : <span aria-hidden className="typ-base">{page.icon || "📄"}</span>,
    meta: page.copying ? <Loader aria-label="Is being copied" size={14} /> : page.template ? <LayoutTemplate aria-label="Template" size={14} /> : undefined,
    disabled: page.copying,
    actions: <PageMenu page={page} shown={id} inFavorites={list === "favourites"} onOpenChange={(on) => setMenu(on ? `${list} ${page.id}` : undefined)} />,
    actionsPinned: menu === `${list} ${page.id}`,
  }), [expanded, id, menu]);
  const rows = tree.rows(expanded);
  const templates = tree.pages.filter((p) => p.template && !p.copying);
  const move = (page: PageId, over: PageId, spot: "before" | "after" | "inside") => {
    const to = dropped(tree, page, over, spot);
    if (!to) return;
    actions.move(page, to);
    if (to.parent) setExpanded((all) => new Set([...all, to.parent!]));
  };
  const step = (page: PageId, by: -1 | 1) => {
    const to = stepped(tree, page, by);
    if (to) actions.move(page, to);
  };
  const navSections: SidebarSectionData[] = sections.map((section) => ({
    id: section.id,
    label: section.name,
    active: section.id === active?.id,
    collapsible: true,
    expandOnSelect: true,
    expanded: section.id === active?.id || expanded.has(`section-${section.id}`),
    onExpandedChange: (next) => setExpanded((all) => { const copy = new Set(all); if (next) copy.add(`section-${section.id}`); else copy.delete(`section-${section.id}`); return copy; }),
    onSelect: () => sectionGo({ section }),
    actions: [
      { label: `New page in ${section.name}`, icon: <Plus />, onClick: () => sectionGo({ section, path: "/new" }) },
    ],
    items: [],
    children: section.id === active?.id && rows.length ? <SidebarTree label="Pages" rows={rows.map((r) => row(r.page, r.depth, r.hasChildren, "pages"))} activeId={id} onOpen={openPage} onToggle={toggle} mayDrop={(page, over, spot) => !tree.byId.get(over)?.copying && !!dropped(tree, page, over, spot)} onDrop={move} onStep={step} /> : undefined,
    empty: <Text variant="caption">No pages. Use + to write the first one.</Text>,
    actionContent: <DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`Options of ${section.name}`} size="sm"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setRenaming(section)}>Rename</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={() => setDeleting(section)}>Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu>,
  }));
  const short = (name: string) => name.length > 40 ? `${name.slice(0, 39)}…` : name;
  const path = page ? tree.byId.has(id!) ? tree.path(id!) : open?.path ?? [] : [];
  const way: BreadcrumbItem[] = page ? [
    ...path.map((p) => ({ label: short(nameOf(p)), href: addressOf(p.id), onOpen: () => openPage(p.id) })),
    { label: short(nameOf(page)), ...(history ? { href: addressOf(page.id), onOpen: () => openPage(page.id) } : {}) },
    ...(history ? [{ label: "History" }] : []),
  ] : [{ label: active?.name ?? "Folio" }, { label: title }];
  return <>
    {state && !state.online ? <Banner tone="warning" icon={<WifiOff />}>No connection. What you write is saved as soon as it is back.</Banner> : null}
    {state?.waiting[0] ? <Banner tone="warning" icon={<TriangleAlert />} label="Open the page" onOpen={() => go(`/p/${state.waiting[0]!.id}`)} actions={<Button size="compact" variant="link" onClick={() => pages.tryNow()}>Try again</Button>}>
      {`“${nameOf(state.waiting[0])}” is not saved. Press here to see why.`}
    </Banner> : null}
    {bar}
    <SidebarShell
      sidebar={{
        title: "Folio",
        defaultWidth: 256,
        minWidth: 224,
        maxWidth: 360,
        resizable: true,
        actions: [
          { label: "New section", icon: <Plus />, onClick: () => setAdding(true) },
          { label: "New database or from a template", icon: <ChevronDown />, onClick: () => setAddingDatabase(true) },
        ],
        items: [{ id: "all", label: "All pages", icon: <FileStack />, onSelect: () => go("/all") }],
        sections: [
          { id: "favourites", label: "Favourites", collapsible: true, items: [], children: favorites.length ? <SidebarTree label="Favourites" rows={favorites.map((page) => row(page, 0, false, "favourites"))} activeId={id} onOpen={openPage} mayDrop={(_, __, spot) => spot !== "inside"} onDrop={(page, over, spot) => {
            const others = favorites.filter((p) => p.id !== page);
            actions.moveFavorite(page, spot === "before" ? over : others[others.findIndex((p) => p.id === over) + 1]?.id);
          }} onStep={(page, by) => {
            const at = favorites.findIndex((p) => p.id === page);
            if (favorites[at + by]) actions.moveFavorite(page, by < 0 ? favorites[at - 1]!.id : favorites[at + 2]?.id);
          }} /> : undefined },
          ...navSections,
        ],
        activeId: id ? `page-${id}` : pathname.endsWith("/all") ? "all" : pathname.endsWith("/trash") ? "trash" : pathname.endsWith("/search") ? "search" : undefined,
        onSelect: (item) => { if (item.id === "trash") go("/trash"); else if (item.id === "all") go("/all"); },
        footerItems: [{ id: "trash", label: "Trash", icon: <Trash2 />, onSelect: () => go("/trash") }],
      }}
      way={way}
      actions={<>
        <IconButton label="Search" size={large ? "md" : "lg"} active={pathname.endsWith("/search")} onClick={() => large ? setFinding(true) : go("/search")}><Search /></IconButton>
        <IconButton label="Help" size={large ? "md" : "lg"} onClick={() => setHelp(true)}><CircleHelp /></IconButton>
        {page && !history ? <>
          <SaveState id={page.id} />
          <IconButton label={favorites.some((p) => p.id === page.id) ? "Remove from favourites" : "Add to favourites"} size={large ? "md" : "lg"} active={favorites.some((p) => p.id === page.id)} onClick={() => actions.favorite(page.id, !favorites.some((p) => p.id === page.id))}><Star /></IconButton>
          <PageMenu page={page} shown={page.id} size={large ? "sm" : "lg"} />
        </> : null}
      </>}
    >{children}</SidebarShell>
    {finding ? <FindPage onClose={() => setFinding(false)} /> : null}
    {help ? <Help onClose={() => setHelp(false)} /> : null}
    <DropdownMenu open={addingDatabase} onOpenChange={setAddingDatabase}>
      <DropdownMenuTrigger asChild><span className="hidden" /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={createDatabase}><Database /> New database</DropdownMenuItem>
        {templates.length ? <><DropdownMenuSeparator /><DropdownMenuLabel>New page from</DropdownMenuLabel></> : null}
        {templates.map((p) => <DropdownMenuItem key={p.id} onSelect={() => void actions.copy(p, { parent: null, fromTemplate: true }).then((n) => n && openPage(n.id))}><PageIcon icon={p.icon} /> {nameOf(p)}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
    {adding ? <NewSection spaces={spaces} onClose={() => setAdding(false)} onAdd={(name, linked) => { const section = navigation.add(name, linked); setAdding(false); sectionGo({ section }); }} /> : null}
    {renaming ? <RenameSection section={renaming} onClose={() => setRenaming(undefined)} onRename={(name) => { navigation.rename(renaming.id, name); setRenaming(undefined); }} /> : null}
    {deleting ? <FormDialog open onOpenChange={(open) => !open && setDeleting(undefined)} title={`Delete the ${deleting.name} section?`} description="This removes the section from navigation. Its linked space and all of its pages are kept." submitLabel="Delete section" submitVariant="danger" onSubmit={() => { navigation.remove(deleting.id); setDeleting(undefined); if (active?.id === deleting.id) navigate(`${pathname.split("/folio/")[0]}/folio`); }}><span /></FormDialog> : null}
  </>;
}

function NewSection({ spaces, onClose, onAdd }: { spaces: Space[]; onClose: () => void; onAdd: (name: string, space: string) => void }) {
  const [name, setName] = useState("");
  const [space, setSpace] = useState(spaces[0]?.id ?? "");
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="New section" submitLabel="Add section" submitDisabled={!name.trim() || !space} onSubmit={() => onAdd(name.trim(), space)}>
    <Field label="Section name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, Marketing" /></Field>
    <Field label="Linked space"><Select value={space} onValueChange={setSpace} options={spaces.map((s) => ({ value: s.id, label: s.name }))} /></Field>
  </FormDialog>;
}

function RenameSection({ section, onClose, onRename }: { section: FolioSection; onClose: () => void; onRename: (name: string) => void }) {
  const [name, setName] = useState(section.name);
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Rename section" description="This changes only the sidebar label. The linked space and its pages stay the same." submitLabel="Rename" submitDisabled={!name.trim()} onSubmit={() => onRename(name.trim())}>
    <Field label="Section name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
  </FormDialog>;
}
const nothing = () => () => {};
function usePage(id: PageId | undefined): OpenPage["state"] | undefined {
  const { pages } = useFolio();
  const page = useSyncExternalStore(pages.subscribe, () => id ? pages.find(id) : undefined);
  return useSyncExternalStore(page?.subscribe ?? nothing, () => page?.state);
}

