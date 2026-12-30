import { useState } from "react";
import { EmptyState, Button, useLargeViewport } from "../../src";
import { open, type Particle } from "../particle";
import { useToast } from "../parts/toasts";
import { makeFixture } from "./mock";
import { BoardsPage } from "./BoardsPage";
import { BoardPage, PinPage } from "./Boards";
import { BookmarksPage, BookmarkPage } from "./Library";
import { MembersDrawer, DeletedPage, ProfilesPage } from "./Connected";
import { ImportPage, ExportPage, SettingsPage } from "./Settings";
import { Dialogs } from "./Dialogs";
import { Shell } from "./Shell";
import type { Fixture, ScreenProps } from "./types";

function View({ path }: { path: string }) {
  const [page = "/keeper", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const profile = page.startsWith("/keeper/profiles/") ? page.slice("/keeper/profiles/".length) : null;
  if (profile) query.set("profile", profile);
  const [fixture, setFixture] = useState<Fixture>(makeFixture);
  const large = useLargeViewport();
  const toast = useToast();
  const state = query.get("state");
  const dialog = query.get("dialog");
  const go = (next: string) => open(next);
  const openDialog = (next: string | null) => {
    const q = new URLSearchParams(query); if (next) q.set("dialog", next); else q.delete("dialog"); open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const update: ScreenProps["update"] = (change) => setFixture((current) => change(current));
  const props: ScreenProps = { state, dialog, query, fixture, update, go, openDialog, toast };
  let content;
  if (page === "/keeper" || page === "/keeper/") content = <BoardsPage {...props} />;
  else if (page === "/keeper/boards") content = <BoardsPage {...props} />;
  else if (page === "/keeper/boards/board-product") content = <BoardPage {...props} />;
  else if (page.startsWith("/keeper/boards/") && page.includes("/pins/")) {
    const pinId = page.slice(page.lastIndexOf("/") + 1);
    content = large ? <><BoardPage {...props} /><PinPage {...props} key={pinId} pinId={pinId} presentation="drawer" onClose={() => go("/keeper/boards/board-product")} /></> : <PinPage {...props} pinId={pinId} />;
  }
  else if (page === "/keeper/bookmarks") content = <BookmarksPage {...props} />;
  else if (page.startsWith("/keeper/bookmarks/")) content = <BookmarkPage {...props} bookmarkId={page.slice("/keeper/bookmarks/".length)} />;
  else if (page === "/keeper/deleted") content = <DeletedPage {...props} />;
  else if (page === "/keeper/profiles" || profile) content = <ProfilesPage {...props} />;
  else if (page === "/keeper/import") content = <ImportPage {...props} />;
  else if (page === "/keeper/export") content = <ExportPage {...props} />;
  else if (page === "/keeper/settings") content = <SettingsPage {...props} />;
  else content = <EmptyState title="This Keeper screen does not exist" description="Choose a real route from the screen selector." action={<Button onClick={() => go("/keeper")}>All boards</Button>} />;
  return <Shell page={page} fixture={fixture}><div key={page} className="contents">{content}</div><MembersDrawer {...props} /><Dialogs {...props} closeDialog={() => openDialog(null)} /></Shell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/keeper${path}`, label, group: name }));
const board = (path: string) => `/boards/board-product${path}`;
const bookmark = (path: string) => `/bookmarks/bookmark-storybook${path}`;

export const keeperParticle: Particle = {
  id: "keeper", name: "Keeper", View,
  screens: [
    ...group("Boards", [
      ["", "Hatched board cards · home"],
      ["/boards", "Active and shared boards"],
      ["/boards?dialog=board", "Create a board"],
      ["/boards?state=empty", "No boards yet"],
      ["/boards?state=loading", "Loading boards"],
      [board(""), "Newest-first pins"],
      [board("?dialog=quick-add"), "Quick Add · board pin"],
      [board("?dialog=section"), "Add a section"],
      [board("?dialog=edit-board"), "Edit board"],
      [board("?section=research"), "Research section selected"],
      [board("?state=empty"), "No pins yet"],
      [board("?state=error"), "An edit could not be saved"],
      [board("?state=permission"), "Access to a private board"],
      [board("?state=loading"), "Loading a board"],
      ["/boards/missing", "Board does not exist"],
    ]),
    ...group("Pin details", [
      [board("/pins/pin-research"), "Link, notes, tags, and metadata"],
      [board("/pins/pin-research?state=edit"), "Edit without changing order"],
      [board("/pins/pin-research?dialog=move-pin"), "Move or copy to a board or section"],
      [board("/pins/pin-research?state=metadata-error"), "Metadata could not be refreshed"],
      [board("/pins/pin-research?state=error"), "Details could not be loaded"],
      [board("/pins/missing"), "Pin does not exist"],
    ]),
    ...group("People & ownership", [
      [board("?dialog=members"), "Members in a side drawer"],
      [board("?dialog=transfer"), "Transfer board ownership"],
      [board("?dialog=private"), "Make a shared board private"],
      [board("?dialog=members&state=error"), "Membership could not be loaded"],
    ]),
    ...group("Private bookmarks", [
      ["/bookmarks", "Folders, search, and filters"],
      ["/bookmarks?folder=folder-design", "Nested design-systems folder"],
      ["/bookmarks?folder=", "Unsorted bookmarks"],
      ["/bookmarks?q=Radix", "Search bookmarks by title"],
      ["/bookmarks?q=documentation", "Search across bookmark titles"],
      ["/bookmarks?dialog=quick-add", "Quick Add · private bookmark"],
      ["/bookmarks?dialog=folder", "New top-level folder"],
      ["/bookmarks?dialog=folder:folder-work", "New nested folder"],
      ["/bookmarks?state=empty", "No bookmarks yet"],
      ["/bookmarks?state=loading", "Loading bookmarks"],
      ["/bookmarks?state=error", "Could not load bookmarks"],
      [bookmark(""), "Bookmark details and metadata"],
      [bookmark("?state=edit"), "Edit a private bookmark"],
      [bookmark("?state=metadata-error"), "Bookmark metadata unavailable"],
      [bookmark("?state=error"), "Bookmark details could not load"],
      ["/bookmarks/missing", "Bookmark does not exist"],
    ]),
    ...group("Deleted & archived", [
      ["/deleted", "Everything recoverable"],
      ["/deleted?kind=bookmark", "Recover private bookmarks"],
      ["/deleted?kind=folder", "Recover folders"],
      ["/deleted?dialog=restore", "Original folder unavailable"],
      ["/deleted?state=empty", "Nothing to recover"],
      ["/deleted?state=loading", "Loading recovery"],
      ["/deleted?state=error", "Recovery could not be loaded"],
    ]),
    ...group("Chrome sync", [
      ["/profiles", "Profile status and retained conflict"],
      ["/profiles?edit=folders", "Inline folder selection"],
      ["/profiles?dialog=conflict", "Resolve a two-way conflict"],
      ["/profiles?dialog=revoke", "Revoke a Chrome profile"],
      ["/profiles/profile-personal", "A healthy second profile"],
      ["/profiles/profile-old", "A revoked profile"],
      ["/profiles?state=error", "Profiles could not be loaded"],
      ["/profiles?state=loading", "Loading profiles"],
    ]),
    ...group("Import & export", [
      ["/import", "Choose a bookmark file"],
      ["/import?state=running", "Import in progress"],
      ["/import?state=complete", "Import complete with committed counts"],
      ["/import?state=failed", "Import failed with row errors"],
      ["/import?state=error", "Import could not be prepared"],
      ["/export", "Choose a portable library export"],
      ["/export?state=running", "Export in progress"],
      ["/export?state=complete", "Export ready to download"],
      ["/export?state=error", "Export could not be prepared"],
    ]),
    ...group("Settings", [
      ["/settings", "Preferences, storage, and connections"],
      ["/settings?state=error", "Settings could not be loaded"],
      ["/settings?state=loading", "Loading settings"],
    ]),
  ],
};

export { keeperParticle as keeper };

