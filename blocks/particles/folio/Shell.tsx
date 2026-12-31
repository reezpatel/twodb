import { FileStack, FileText, History, MoreHorizontal, Plus, Search, Star, Trash2, WifiOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Banner, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, SidebarShell, Text, useLargeViewport, type SidebarItem, type SidebarSectionData } from "../../src";
import { newPagePath } from "./index";
import { personalPages, pages, root, type PageItem } from "./mock";
import { flatten, type ScreenProps } from "./types";

export interface FolioSection {
  id: string;
  name: string;
  space: string;
  spaceId: "atlas" | "personal";
  pages: PageItem[];
}
const sections: FolioSection[] = [
  { id: "product", name: "Product", space: "Atlas team", spaceId: "atlas", pages: pages[0]!.children ?? [] },
  { id: "projects", name: "Projects", space: "Atlas team", spaceId: "atlas", pages: [pages[1]!] },
  { id: "company", name: "Company", space: "Atlas team", spaceId: "atlas", pages: pages[2]!.children ?? [] },
  { id: "personal", name: "Personal", space: "Personal space", spaceId: "personal", pages: personalPages },
];

export function FolioShell(props: ScreenProps & { children: ReactNode }) {
  const { page, state, go, openDialog, toast, children } = props;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(sections.map((section) => section.id)));
  const id = page.startsWith(`${root}/p/`) || page.startsWith(`${root}/db/`) ? page.split("/")[3] : undefined;
  const personal = props.query.get("section") === "personal";
  const inferred = id && sections.find((section) => section.spaceId === (personal ? "personal" : "atlas") && flatten(section.pages).some((item) => item.id === id))?.id;
  const active = sections.find((section) => section.id === props.query.get("section")) ?? sections.find((section) => section.id === (personal ? "personal" : inferred)) ?? sections[0]!;
  const large = useLargeViewport();
  const newPage = (parent?: string) => {
    props.go(newPagePath(active.id, parent));
    toast(`New blank page in ${active.name}.`);
  };
  const addPage = (section: FolioSection) => {
    setExpanded((all) => new Set([...all, section.id]));
    props.go(newPagePath(section.id));
    toast(`New blank page in ${section.name}.`);
  };
  useEffect(() => {
    let prefix = false;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const typing = event.target instanceof Element ? event.target.closest("input, textarea, select, [contenteditable=true]") : null;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") { event.preventDefault(); go(`${root}/search?section=${active.id}`); return; }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      const letter = event.key.toLowerCase();
      if (prefix && letter === "a") { event.preventDefault(); go(`${root}/all?section=${active.id}`); prefix = false; return; }
      if (prefix && letter === "t") { event.preventDefault(); go(`${root}/trash?section=${active.id}`); prefix = false; return; }
      prefix = letter === "g";
      if (letter === "c") { event.preventDefault(); newPage(); }
      else if (event.key === "?") { event.preventDefault(); openDialog("help"); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [go, active.id]);
  const all = flatten(active.pages);
  const current = all.find((item) => item.id === id);
  const isNewPage = id === "new-page" || !!id?.startsWith("new-page-");
  const project = id?.startsWith("row-") ? id.slice(4) : undefined;
  const projectName = project ? ({ atlas: "Atlas mobile", onboarding: "Onboarding refresh" } as Record<string, string>)[project] : undefined;
  const title = current?.title ?? (isNewPage ? "Untitled" : projectName) ?? (page.startsWith(`${root}/all`) ? "All pages" : page.startsWith(`${root}/search`) ? "Search" : page.startsWith(`${root}/trash`) ? "Trash" : active.name);
  const history = page.endsWith("/history");
  const sectionQuery = (section: FolioSection) => `?section=${section.id}`;
  const pagePath = (item: PageItem, section: FolioSection) => `${root}/${item.kind === "database" ? "db" : "p"}/${item.id}${sectionQuery(section)}`;
  const asItems = (items: PageItem[], section: FolioSection): SidebarItem[] => items.map((item) => ({
    id: pagePath(item, section),
    label: item.title,
    icon: <span aria-hidden className="typ-body">{item.icon}</span>,
    children: item.children ? asItems(item.children, section) : undefined,
    expanded: true,
    meta: item.template ? <Text variant="hint">Template</Text> : undefined,
  }));
  const sectionData: SidebarSectionData[] = [
    { id: "favourites", label: "Favourites", collapsible: true, items: [{ id: `${root}/p/launch-brief?section=product`, label: "Spring launch brief", icon: <span aria-hidden>🌱</span> }, { id: `${root}/db/projects?section=projects`, label: "Projects", icon: <span aria-hidden>🗂️</span> }] },
    ...(state === "empty" ? [] : sections.map((section): SidebarSectionData => ({
      id: section.id,
      label: section.name,
      collapsible: true,
      expanded: expanded.has(section.id),
      onExpandedChange: (next) => setExpanded((all) => { const copy = new Set(all); if (next) copy.add(section.id); else copy.delete(section.id); return copy; }),
      onSelect: () => {
        setExpanded((all) => new Set([...all, section.id]));
        const first = section.pages[0];
        go(first ? pagePath(first, section) : `${root}/section/${section.id}${sectionQuery(section)}`);
      },
      actions: [
        { label: `New page in ${section.name}`, icon: <Plus />, onClick: () => addPage(section) },
        { label: `Section settings · linked to ${section.space}`, icon: <MoreHorizontal />, onClick: () => props.setQuery({ section: section.id, dialog: "section-settings" }) },
      ],
      items: [...(isNewPage && active.id === section.id ? [{ id: `${root}/p/${id}${sectionQuery(section)}`, label: "Untitled", icon: <FileText /> }] : []), ...asItems(section.pages, section)],
      empty: <Text variant="caption">No pages. Use + to write the first one.</Text>,
    }))),
  ];
  const activeItem = id ? current ?? { id, title, icon: "", kind: props.query.get("converted") === "yes" || page.startsWith(`${root}/db/`) ? "database" as const : "page" as const } : undefined;
  const activeId = activeItem ? pagePath(activeItem, active) : undefined;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {state === "offline" ? <Banner tone="warning" icon={<WifiOff />}>You are offline. Changes stay here and will sync when the connection returns.</Banner> : null}
      {state === "unsaved" ? <Banner tone="warning" icon={<History />} actions={<Button size="compact" variant="ghost" onClick={() => toast("The page was saved in this preview.")}>Try again</Button>}>One change is not saved. Your text is still here.</Banner> : null}
      <SidebarShell
        sidebar={{
          title: "Folio",
          defaultWidth: 272,
          minWidth: 240,
          maxWidth: 360,
          resizable: true,
          actions: [{ label: "New section", icon: <Plus />, onClick: () => openDialog("section") }],
          items: [
            { id: `${root}/all${sectionQuery(active)}`, label: "All pages", icon: <FileStack /> },
          ],
          sections: sectionData,
          activeId,
          onSelect: (item) => go(item.id),
          footerItems: [
            { id: `${root}/trash${sectionQuery(active)}`, label: "Trash", icon: <Trash2 /> },
          ],
        }}
        way={[{ label: active.name }, ...(history ? [{ label: title }, { label: "History" }] : [{ label: title }])]}
        actions={<>
          <IconButton label="Search" size={large ? "md" : "lg"} active={page === `${root}/search`} onClick={() => go(`${root}/search${sectionQuery(active)}`)}><Search /></IconButton>
          {id && !history ? <>
          {large ? <Text variant="hint">{state === "saving" ? "Saving…" : state === "unsaved" ? "Not saved" : "Saved"}</Text> : null}
          <IconButton label="Favourite this page" size={large ? "md" : "lg"} active={id === "launch-brief"} onClick={() => toast("Favourite updated in this preview.")}><Star /></IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><IconButton label="Page actions" size={large ? "md" : "lg"}><MoreHorizontal /></IconButton></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => newPage(id)}><Plus /> New page inside</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDialog("move")}><FileText /> Move under…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toast("A copy was made in this preview.")}><FileStack /> Make a copy</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toast("This page can now be used as a template.")}>Use as template</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => toast("The page link was copied.")}>Copy link</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openDialog("export")}>Export</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go(`${root}/p/${id}/history${sectionQuery(active)}`)}><History /> History</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => openDialog("delete")}><Trash2 /> Move to trash</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </> : null}
        </>}
      >
        {children}
      </SidebarShell>
    </div>
  );
}

