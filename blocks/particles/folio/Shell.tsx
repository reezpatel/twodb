import { CircleHelp, FileStack, FileText, History, MoreHorizontal, Plus, Search, Star, Trash2, WifiOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Banner, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, SidebarShell, Text, useLargeViewport, type SidebarItem } from "../../src";
import { newPagePath } from "./index";
import { pages, personalPages, root, type PageItem } from "./mock";
import { flatten, type ScreenProps } from "./types";
import { SpacePicker } from "./SpacePicker";

export function FolioShell(props: ScreenProps & { children: ReactNode }) {
  const { page, state, go, openDialog, toast, children } = props;
  const [filter, setFilter] = useState("");
  const newPage = (parent?: string) => { props.go(newPagePath(props.query.get("space"), parent)); toast("New blank page created."); };
  const personal = props.query.get("space") === "personal";
  const large = useLargeViewport();
  useEffect(() => {
    let prefix = false;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const typing = event.target instanceof Element ? event.target.closest("input, textarea, select, [contenteditable=true]") : null;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault(); go(`${root}/search`); return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      const letter = event.key.toLowerCase();
      if (prefix && letter === "a") { event.preventDefault(); go(`${root}/all`); prefix = false; return; }
      if (prefix && letter === "t") { event.preventDefault(); go(`${root}/trash`); prefix = false; return; }
      prefix = letter === "g";
      if (letter === "c") { event.preventDefault(); newPage(); }
      else if (event.key === "?") { event.preventDefault(); openDialog("help"); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [go, newPage]);
  const id = page.startsWith(`${root}/p/`) || page.startsWith(`${root}/db/`) ? page.split("/")[3] : undefined;
  const tree = personal ? personalPages : pages;
  const isNewPage = id === "new-page" || !!id?.startsWith("new-page-");
  const spaceQuery = personal ? "?space=personal" : "";
  const all = flatten(tree);
  const current = all.find((item) => item.id === id);
  const project = id?.startsWith("row-") ? id.slice(4) : undefined;
  const projectName = project ? ({ atlas: "Atlas mobile", onboarding: "Onboarding refresh" } as Record<string, string>)[project] : undefined;
  const title = page.startsWith(`${root}/db/research`) ? "Research repository" : page.startsWith(`${root}/db/projects`) ? "Projects" : page.startsWith(`${root}/db/meeting-notes`) ? (personal ? "Ideas to revisit" : "Meeting notes") : current?.title ?? projectName ?? (page.startsWith(`${root}/all`) ? "All pages" : page.startsWith(`${root}/search`) ? "Search" : page.startsWith(`${root}/trash`) ? "Trash" : "Folio");
  const history = page.endsWith("/history");
  const asItems = (items: PageItem[]): SidebarItem[] => items.filter((item) => !filter || `${item.title} ${item.children?.map((child) => child.title).join(" ")}`.toLowerCase().includes(filter.toLowerCase())).map((item) => ({
    id: item.kind === "database" || item.id === "meeting-notes" ? `${root}/db/${item.id}` : `${root}/p/${item.id}`,
    label: item.title,
    icon: <span aria-hidden className="typ-body">{item.icon}</span>,
    children: item.children ? asItems(item.children) : undefined,
    expanded: true,
    meta: item.template ? <Text variant="hint">Template</Text> : undefined,
  }));
  const way = page.startsWith(`${root}/db/`) ? [{ label: title }] : current?.id === "launch-brief" || current?.id === "research" || current?.id === "meeting-notes"
    ? [{ label: "Product", href: `#${root}/p/product${spaceQuery}` }, { label: title }]
    : projectName ? [{ label: "Projects", href: `#${root}/db/projects${spaceQuery}` }, { label: projectName }]
      : [{ label: title }];
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {state === "offline" ? <Banner tone="warning" icon={<WifiOff />}>You are offline. Changes stay here and will sync when the connection returns.</Banner> : null}
      {state === "unsaved" ? <Banner tone="warning" icon={<History />} actions={<Button size="compact" variant="ghost" onClick={() => toast("The page was saved in this preview.")}>Try again</Button>}>One change is not saved. Your text is still here.</Banner> : null}
      <SidebarShell
        sidebar={{
          title: "Folio",
          defaultWidth: 248,
          minWidth: 216,
          maxWidth: 340,
          resizable: true,
          actions: [{ label: "New page", icon: <Plus />, onClick: () => newPage() }],
          toolbar: <SpacePicker query={props.query} setQuery={props.setQuery} toast={toast} />,
          search: { value: filter, onChange: setFilter, placeholder: "Filter pages…", label: "Filter the page tree" },
          items: [
            { id: `${root}/search`, label: "Search", icon: <Search />, shortcut: "⌘ K" },
            { id: `${root}/all`, label: "All pages", icon: <FileStack /> },
          ],
          sections: [
            { id: "favourites", label: "Favourites", collapsible: true, items: [{ id: `${root}/p/launch-brief`, label: "Spring launch brief", icon: <span aria-hidden>🌱</span> }, { id: `${root}/db/projects`, label: "Projects", icon: <span aria-hidden>◫</span> }] },
            { id: "pages", label: "Pages", actions: [{ label: "New page", icon: <Plus />, onClick: () => newPage() }], items: state === "empty" ? [] : [...(isNewPage ? [{ id: `${root}/p/${id}`, label: "Untitled", icon: <FileText /> }] : []), ...asItems(tree)], empty: <Text variant="caption">No page yet. Create one to begin.</Text> },
          ],
          activeId: id === "meeting-notes" ? `${root}/db/meeting-notes` : page.startsWith(`${root}/db/`) ? page : id === "projects" ? `${root}/db/projects` : `${root}/p/${id}`,
          onSelect: (item) => go(item.id),
          footerItems: [
            { id: `${root}/trash`, label: "Trash", icon: <Trash2 /> },
            { id: "help", label: "Help & shortcuts", icon: <CircleHelp />, onSelect: () => openDialog("help") },
          ],
        }}
        way={[{ label: "Folio", href: `#${root}/p/launch-brief${spaceQuery}` }, ...(history ? [...way.slice(0, -1), { label: title, href: `#${root}/p/${id}${spaceQuery}` }, { label: "History" }] : way)]}
        actions={id && !history ? <>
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
              <DropdownMenuItem onSelect={() => go(`${root}/p/${id}/history`)}><History /> History</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => openDialog("delete")}><Trash2 /> Move to trash</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </> : null}
      >
        {children}
      </SidebarShell>
    </div>
  );
}

