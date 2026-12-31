import { open, type Particle } from "../particle";
import { Toasts, useToast } from "../parts/toasts";
import { FolioShell } from "./Shell";
import { EmptyPage, PageScreen } from "./PageScreen";
import { DatabaseScreen, type ViewName } from "./DatabaseScreen";
import { HistoryPage, NotFound, SearchPage, TrashPage } from "./OtherPages";
import { Dialogs } from "./Dialogs";
import { AllPagesScreen } from "./AllPages";
import { ConvertedDatabaseScreen } from "./ConvertedDatabase";
import { root } from "./mock";
import type { ScreenProps } from "./types";

function View({ path }: { path: string }) {
  return <Toasts><Routed path={path} /></Toasts>;
}

export function newPagePath(section: string | null, parent?: string) {
  const id = `new-page-${Date.now()}`;
  const query = new URLSearchParams({ fresh: "yes" });
  if (section && section !== "atlas") query.set("section", section);
  if (parent && parent !== "new-page" && !parent.startsWith("new-page-") && !parent.startsWith("row-")) query.set("parent", parent);
  return `${root}/p/${id}?${query}`;
}

function Routed({ path }: { path: string }) {
  const [page = root, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const dialog = query.get("dialog");
  const go = (next: string) => open(next);
  const setQuery = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(query);
    if (Object.prototype.hasOwnProperty.call(changes, "section")) for (const key of [...next.keys()]) if (key !== "section") next.delete(key);
    for (const [key, value] of Object.entries(changes)) value === null ? next.delete(key) : next.set(key, value);
    open(`${page}${next.size ? `?${next}` : ""}`);
  };
  const newPage = () => open(newPagePath(query.get("section")));
  const openDialog = (next: string | null) => setQuery({ dialog: next });
  const toast = useToast();
  const props: ScreenProps = { page, state, dialog, query, go, setQuery, openDialog, toast };
  const parts = page.split("/").filter(Boolean);
  let content;
  if (page === root || page === `${root}/`) content = state === "empty" ? <EmptyPage onNew={newPage} onDatabase={() => openDialog("new-database")} /> : <PageScreen {...props} id="launch-brief" />;
  else if (page === `${root}/search`) content = <SearchPage {...props} />;
  else if (page === `${root}/trash`) content = <TrashPage {...props} />;
  else if (page.startsWith(`${root}/section/`)) content = <EmptyPage onNew={newPage} onDatabase={() => openDialog("new-database")} />;
  else if (page === `${root}/all`) content = <AllPagesScreen {...props} />;
  else if (page.startsWith(`${root}/db/`)) {
    const database = parts[2] ?? "projects";
    const view = (parts[3] ?? "table") as ViewName;
    content = database === "meeting-notes" ? <ConvertedDatabaseScreen {...props} id={database} /> : ["table", "board", "calendar", "list", "gallery"].includes(view) ? <DatabaseScreen {...props} database={database} view={view} /> : <NotFound go={go} />;
  } else if (page.startsWith(`${root}/p/`)) {
    const id = parts[2] ?? "launch-brief";
    content = parts[3] === "history" ? <HistoryPage {...props} id={id} /> : <PageScreen key={id} {...props} id={id} />;
  } else content = <NotFound go={go} />;
  return <FolioShell {...props}><div key={path} className="contents">{content}</div><Dialogs {...props} /></FolioShell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${path}`, label, group: name }));

export const folioParticle: Particle = {
  id: "folio", name: "Folio", View,
  screens: [
    ...group("Pages & writing", [
      ["/p/launch-brief", "Space-linked sections · default"],
      ["/p/launch-brief?dialog=section", "Add a section and link its space"],
      ["/p/launch-brief?dialog=link-space", "Change the section’s linked space"],
      ["/p/launch-brief?dialog=delete-section", "Delete a section, keep its space"],
      ["/p/launch-brief?section=personal", "Personal section · another space"],
      ["/p/launch-brief?section=product&dialog=section-settings", "Section settings and linked space"],
      ["/p/meeting-notes", "Meeting notes · short document"],
      ["/p/launch-brief?state=conflict", "Resolve an editing conflict"],
      ["/p/launch-brief?state=saving", "Saving changes"],
      ["/p/launch-brief?state=unsaved", "A change is not saved"],
      ["/p/launch-brief?state=offline", "Offline, edits kept locally"],
      ["/p/launch-brief?state=loading", "Loading a page"],
      ["/p/launch-brief?state=error", "Page could not be loaded"],
      ["/p/missing?state=missing", "Page does not exist"],
      ["/p/weekly?state=template", "A reusable page template"],
      ["/p/meeting-notes?dialog=convert", "/database · convert page to table"],
      ["/p/launch-brief?inline=new", "Inline database · create or link"],
      ["/p/launch-brief?inline=board", "Inline database · board view"],
      ["/p/launch-brief?inline=calendar", "Inline database · calendar view"],
      ["/p/launch-brief?inline=gallery", "Inline database · gallery view"],
      ["/p/launch-brief?inline=error", "Inline database · source deleted"],
      ["/p/launch-brief?inline=loading", "Inline database · loading"],
      ["/db/meeting-notes", "Converted table · original text in first row"],
      ["/db/meeting-notes?row=meeting-notes-first-row", "First row contains the original page"],
      ["/p/launch-brief?dialog=move", "Move page in the tree"],
      ["/p/launch-brief?dialog=export", "Export a page and its children"],
      ["/p/launch-brief?dialog=delete", "Move page to trash"],
    ]),
    ...group("Database views", [
      ["/db/projects", "Projects · table and totals"],
      ["/db/projects/table?row=atlas", "Table with a row open beside it"],
      ["/db/projects/table?search=on&q=mobile", "Search within a database"],
      ["/db/projects/table?filter=In%20progress&sort=due&group=status", "Filter, sort and group"],
      ["/db/projects/board", "Projects · board by status"],
      ["/db/projects/calendar", "Projects · calendar"],
      ["/db/projects/list", "Projects · compact list"],
      ["/db/projects/gallery", "Projects · gallery"],
      ["/db/projects?dialog=new-row", "Create a database row"],
      ["/db/projects?dialog=property", "Add a property"],
      ["/db/projects?dialog=edit-property", "Change a property with data"],
      ["/db/projects?dialog=view", "Add a database view"],
      ["/db/projects?dialog=templates", "Templates for new rows"],
      ["/db/projects?dialog=sql", "Read-only SQL query"],
      ["/db/projects?dialog=deleted-properties", "Restore deleted properties"],
      ["/db/projects?dialog=deleted-rows", "Restore deleted rows"],
      ["/db/projects?state=empty", "Empty database"],
      ["/db/projects?state=loading", "Loading a database"],
      ["/db/projects?state=error", "Database could not be loaded"],
      ["/db/projects?state=conflict", "A row changed elsewhere"],
      ["/db/research", "Research repository · ready to begin"],
      ["/all", "All pages and their properties"],
    ]),
    ...group("Records & history", [
      ["/p/row-atlas", "Database row as a full page"],
      ["/p/row-onboarding", "A second row with shared properties"],
      ["/p/launch-brief/history", "Browse page history"],
      ["/p/launch-brief/history?version=v3", "Preview an earlier version"],
      ["/p/launch-brief/history?version=v2&dialog=restore", "Restore an earlier version"],
      ["/p/launch-brief/history?state=empty", "No earlier versions"],
      ["/p/launch-brief/history?state=loading", "Loading history"],
    ]),
    ...group("Find & recover", [
      ["/search", "Search across pages and records"],
      ["/search?q=&kind=Page", "Browse every page"],
      ["/search?q=not-found", "No matching results"],
      ["/search?state=loading", "Searching"],
      ["/search?state=error", "Search unavailable"],
      ["/trash", "Deleted pages and time remaining"],
      ["/trash?state=empty", "Empty trash"],
      ["/trash?state=loading", "Loading trash"],
      ["/trash?state=error", "Trash could not be loaded"],
    ]),
    ...group("Create & system states", [
      ["?state=empty", "An empty Folio space"],
      ["/p/new-page?fresh=yes", "Blank page created directly by +"],
      ["?dialog=new-database", "Create a database"],
      ["?dialog=help", "Help and keyboard shortcuts"],
      ["/p/launch-brief?dialog=export&state=exporting", "Export in progress"],
      ["/p/launch-brief?dialog=export&state=exported", "Export ready to download"],
      ["/p/launch-brief?dialog=export&state=export-error", "Export failed"],
    ]),
  ],
};

export { folioParticle as folio };

