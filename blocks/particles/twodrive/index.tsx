import { useState } from "react";
import { open, type Particle, type ParticleScreen } from "../particle";
import { Dialogs } from "./Dialogs";
import { ArchivePage, ActivityPage } from "./MorePages";
import { CollectionPage, DrivePage, NotFound, SearchPage, TrashPage } from "./Pages";
import { PublicPage, PublicPreview } from "./Public";
import { Shell } from "./Shell";
import { StoragePage } from "./Storage";
import { MountsPage } from "./Mounts";
import { initialFixture } from "./mock";
import type { Fixture } from "./types";

const mockToast = () => {};

function View({ path }: { path: string }) {
  const [fixture, setFixture] = useState<Fixture>(initialFixture);
  const [page = "/twodrive/d/personal", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const dialog = query.get("dialog");
  const go = (next: string) => open(next.startsWith("/twodrive") ? next : `/twodrive${next}`);
  const change = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(patch)) { if (value) next.set(key, value); else next.delete(key); }
    const suffix = next.toString();
    go(`${page}${suffix ? `?${suffix}` : ""}`);
  };
  const props = { path, page, query, fixture, state, dialog, go, change, update: setFixture, toast: mockToast };
  if (page === "/twodrive/shared-link/preview") return <PublicPreview {...props} />;
  if (page === "/twodrive/shared-link") return <><PublicPage {...props} />{dialog === "public-preview" ? <PublicPreviewDialog {...props} /> : null}</>;
  let content;
  if (page === "/twodrive" || page === "/twodrive/" || page.startsWith("/twodrive/d/")) content = <DrivePage {...props} />;
  else if (page === "/twodrive/recent" || page === "/twodrive/starred" || page === "/twodrive/shared") content = <CollectionPage {...props} kind={page === "/twodrive/recent" ? "recent" : page === "/twodrive/starred" ? "starred" : "shared"} />;
  else if (page === "/twodrive/search") content = <SearchPage {...props} />;
  else if (page === "/twodrive/trash") content = <TrashPage {...props} />;
  else if (page === "/twodrive/activity") content = <ActivityPage {...props} />;
  else if (page.startsWith("/twodrive/archives/")) content = <ArchivePage {...props} />;
  else if (page === "/twodrive/storage") content = <StoragePage {...props} />;
  else if (page === "/twodrive/mounts") content = <MountsPage {...props} />;
  else content = <NotFound {...props} />;
  return <Shell {...props}><div key={page}>{content}</div><Dialogs {...props} /></Shell>;
}

/** Public links have no workspace navigation. Their preview is deliberately a separate read-only surface. */
function PublicPreviewDialog(props: Parameters<typeof PublicPreview>[0]) {
  return <div className="fixed inset-0 z-50 overflow-auto"><PublicPreview {...props} page="/twodrive/shared-link/preview" /></div>;
}

const group = (name: string, screens: [string, string][]): ParticleScreen[] => screens.map(([path, label]) => ({ path: `/twodrive${path}`, label, group: name }));

const screens: ParticleScreen[] = [
  ...group("Files", [
    ["/d/personal", "My Files · list"],
    ["/d/personal?view=grid", "My Files · grid"],
    ["/d/personal?details=brief", "File details sidebar"],
    ["/d/personal?view=grid&details=projects", "Folder details sidebar"],
    ["/d/personal/f/projects", "A nested folder"],
    ["/d/personal/f/projects?view=grid", "A nested folder · grid"],
    ["/d/personal/f/atlas-brand?view=grid", "Brand assets"],
    ["/d/atlas", "A shared drive"],
    ["/d/media", "A read-only mount"],
    ["/d/personal?state=empty", "An empty drive"],
    ["/d/personal?state=loading", "Loading files"],
    ["/d/personal?state=error", "Could not read the folder"],
    ["/d/personal?state=offline", "Offline"],
    ["/d/personal?more=1", "More items available"],
    ["/d/personal?transfers=open", "Uploads in progress"],
  ]),
  ...group("Collections & search", [
    ["/recent", "Recent"],
    ["/recent?state=empty", "No recent items"],
    ["/starred", "Starred"],
    ["/starred?state=empty", "No starred items"],
    ["/shared", "Shared with me"],
    ["/shared?state=empty", "Nothing shared with me"],
    ["/search", "Search · start"],
    ["/search?q=atlas", "Search · results"],
    ["/search?q=not-here", "Search · no results"],
    ["/search?q=atlas&state=loading", "Search · loading"],
    ["/search?q=atlas&state=error", "Search · failed"],
  ]),
  ...group("File actions", [
    ["/d/personal?dialog=new-folder", "New folder"],
    ["/d/personal?dialog=new-drive", "New shared drive"],
    ["/d/personal?dialog=rename&item=notes", "Rename a file"],
    ["/d/personal?dialog=preview&item=brief", "Preview a PDF"],
    ["/d/personal/f/atlas-brand?dialog=preview&item=hero", "Preview an image"],
    ["/d/personal?dialog=preview&item=notes", "Preview text"],
    ["/d/personal/f/atlas-brand?dialog=preview&item=prototype", "Preview unavailable"],
    ["/d/personal?dialog=share&item=atlas-brand", "Share with workspace members"],
    ["/d/personal?dialog=share&item=atlas-brand&section=links", "Sharing · public links"],
    ["/d/personal?dialog=move&item=brief", "Move to another folder"],
    ["/d/personal?dialog=copy&item=brief", "Copy to another drive"],
    ["/d/personal?dialog=delete&item=notes", "Move to trash"],
    ["/d/media?dialog=delete-permanent&item=mountain", "Delete a host file permanently"],
    ["/d/personal?dialog=archive&item=projects", "Create a ZIP"],
  ]),
  ...group("Uploads", [
    ["/d/personal?dialog=upload", "Upload files and review a conflict"],
    ["/d/personal?dialog=upload-folder", "Upload a folder recursively"],
    ["/d/personal?dialog=upload&view=grid", "Upload over a grid"],
  ]),
  ...group("Activity & recovery", [
    ["/activity", "Background operations"],
    ["/activity?state=empty", "No background activity"],
    ["/activity?state=loading", "Loading activity"],
    ["/activity?tab=archives", "Archives"],
    ["/archives/atlas-launch", "A ZIP ready to download"],
    ["/archives/photos", "A ZIP being prepared"],
    ["/archives/old", "An expired ZIP"],
    ["/trash", "Trash"],
    ["/trash?state=empty", "Empty trash"],
    ["/trash?dialog=restore&item=trash-notes", "Restore an item"],
    ["/trash?dialog=delete-permanent&item=trash-notes", "Permanently delete from trash"],
    ["/trash?dialog=empty-trash", "Empty trash"],
  ]),
  ...group("Administration", [
    ["/storage", "Workspace storage use"],
    ["/mounts", "Mounts"],
    ["/mounts?state=empty", "No mounts"],
    ["/mounts?dialog=mount", "Register a mount"],
    ["/mounts?dialog=mount-edit", "Edit mount settings"],
    ["/mounts?dialog=mount-remove", "Remove a mount"],
  ]),
  ...group("Public sharing", [
    ["/shared-link", "Read-only shared folder"],
    ["/shared-link?view=grid", "Public folder · grid"],
    ["/shared-link/preview?item=hero", "Public file preview"],
    ["/shared-link?state=empty", "An empty shared folder"],
    ["/shared-link?state=expired", "Expired public link"],
    ["/shared-link?state=revoked", "Revoked public link"],
  ]),
  ...group("Errors", [["/not-a-screen", "Unknown screen"]]),
];

export const twoDrive: Particle = { id: "twodrive", name: "TwoDrive", View, screens };
