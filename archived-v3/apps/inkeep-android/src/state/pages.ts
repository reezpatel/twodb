export type AppPage =
  | { kind: "boards" }
  | { kind: "board"; boardId: string }
  | { kind: "pin"; pinId: string; boardId?: string }
  | { kind: "bookmarks"; folderId?: string }
  | { kind: "settings" };

/** The same board + `?pin=` convention as Console, with `/pins/:id` for direct native links. */
export function pagePath(page: AppPage): string {
  if (page.kind === "board") return `/boards/${encodeURIComponent(page.boardId)}`;
  if (page.kind === "pin") {
    const path = page.boardId ? `/boards/${encodeURIComponent(page.boardId)}` : `/pins/${encodeURIComponent(page.pinId)}`;
    return page.boardId ? `${path}?pin=${encodeURIComponent(page.pinId)}` : path;
  }
  if (page.kind === "bookmarks") return page.folderId ? `/bookmarks/${encodeURIComponent(page.folderId)}` : "/bookmarks";
  return page.kind === "settings" ? "/settings" : "/";
}

/** Parse only app-local HTTP or Tauri URLs, never an arbitrary external destination. */
export function pageFromPath(value: string): AppPage | null {
  try {
    const url = new URL(value, "http://inkeep.local");
    const localHttp = /^https?:$/.test(url.protocol) && ["inkeep.local", "localhost", "127.0.0.1", "tauri.localhost"].includes(url.hostname);
    const localTauri = url.protocol === "tauri:" && url.hostname === "localhost";
    if (!localHttp && !localTauri) return null;
    const parts = url.pathname.split("/").filter(Boolean).map(safeDecode);
    if (parts.some((part) => part === null)) return null;
    if (parts.length === 0) return { kind: "boards" };
    if (parts[0] === "boards" && parts.length === 2 && parts[1]) {
      const pinId = url.searchParams.get("pin")?.trim();
      return pinId ? { kind: "pin", pinId, boardId: parts[1] } : { kind: "board", boardId: parts[1] };
    }
    if (parts[0] === "pins" && parts.length === 2 && parts[1]) return { kind: "pin", pinId: parts[1] };
    if (parts[0] === "bookmarks" && parts.length <= 2) return { kind: "bookmarks", folderId: parts[1] ?? undefined };
    if (parts[0] === "settings" && parts.length === 1) return { kind: "settings" };
    return null;
  } catch {
    return null;
  }
}

export function pageFromLocation(location: Pick<Location, "pathname" | "search" | "hash">): AppPage | null {
  return pageFromPath(`${location.pathname}${location.search}${location.hash}`);
}

export function pinBoard(page: AppPage, boardId: string): AppPage {
  return page.kind === "pin" && !page.boardId ? { ...page, boardId } : page;
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
