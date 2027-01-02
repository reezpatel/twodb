import { Archive, Bookmark, Globe2, Plus, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { Chip, Fab, Page, SidebarShell } from "../../src";
import type { Fixture } from "./types";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { KeeperSearch } from "./Search";

const below = [
  { id: "/keeper/profiles", label: "Chrome sync", icon: <Globe2 />, badge: "1" },
  { id: "/keeper/deleted", label: "Deleted", icon: <Archive /> },
  { id: "/keeper/settings", label: "Settings", icon: <Settings /> },
];

function bookmarkFolders(fixture: Fixture, id: string | null) {
  const path = [];
  let current = id;
  while (current) {
    const folder = fixture.folders.find((item) => item.id === current);
    if (!folder) break;
    path.unshift(folder);
    current = folder.parent;
  }
  return path;
}

/** Keeper owns its app menu; the hub and workspace picker stay outside the particle. */
export function Shell({ page, fixture, children }: { page: string; fixture: Fixture; children: ReactNode }) {
  const boardItems = fixture.boards.map((board) => ({
    id: `/keeper/boards/${board.id}`, label: board.name, icon: <span aria-hidden className="typ-body">{board.icon}</span>, badge: fixture.pins.filter((pin) => pin.board === board.id).length,
  }));
  const boardPath = page.match(/^\/keeper\/boards\/([^/]+)/)?.[1];
  const bookmark = page.startsWith("/keeper/bookmarks/") ? fixture.bookmarks.find((item) => page.endsWith(`/${item.id}`)) : undefined;
  const active = boardPath ? `/keeper/boards/${boardPath}` : below.find((item) => page.startsWith(item.id))?.id ?? "/keeper/bookmarks";
  const title = page === "/keeper" || page === "/keeper/boards" ? "Boards" : page.split("/")[2]?.replace(/(^|[-_])\w/g, (s) => s.toUpperCase()).replaceAll("-", " ") ?? "Keeper";
  const way = bookmark ? [{ label: "Keeper", href: "#/keeper" }, { label: "Bookmarks", href: "#/keeper/bookmarks" }, ...bookmarkFolders(fixture, bookmark.folder).map((folder) => ({ label: folder.name, href: `#/keeper/bookmarks?folder=${folder.id}` })), { label: bookmark.title }] : [{ label: "Keeper", href: "#/keeper" }, { label: title }];
  const basePage = page.split("?")[0] ?? page;
  const isBoardsRoot = basePage === "/keeper" || basePage === "/keeper/boards";
  const isBookmarksArea = basePage === "/keeper/bookmarks" || basePage.startsWith("/keeper/bookmarks/");
  const fab = isBoardsRoot
    ? { label: "New board", dialog: "board" }
    : boardPath
      ? { label: "Add pin", dialog: "quick-add" }
      : isBookmarksArea
        ? { label: "Add bookmark", dialog: "quick-add" }
        : { label: "Add to Keeper", dialog: "quick-add" };
  return <Toasts><SidebarShell
    sidebar={{
      title: "Keeper", defaultWidth: 224,
      actions: [{ label: "Quick add", icon: <Plus />, onClick: () => open(`${page}${page.includes("?") ? "&" : "?"}dialog=quick-add`) }],
      items: [{ id: "/keeper/bookmarks", label: "Bookmarks", icon: <Bookmark /> }],
      sections: [{ id: "boards", label: "Boards", href: "#/keeper", items: boardItems }],
      footerItems: below,
      activeId: active, onSelect: (item) => open(item.id),
    }}
    way={way}
    actions={<><KeeperSearch fixture={fixture} /><Chip readOnly dot size="sm" tone="success">Online</Chip></>}
  ><Page as="div" width="wide" className="pt-4">{children}</Page><Fab label={fab.label} icon={<Plus />} onClick={() => open(`${page}${page.includes("?") ? "&" : "?"}dialog=${fab.dialog}`)}>{fab.label}</Fab></SidebarShell></Toasts>;
}

