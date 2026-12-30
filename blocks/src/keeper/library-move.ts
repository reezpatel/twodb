import { useEffect, useState } from "react";
import type { KeeperMoveSelection } from "./bookmark-row";

export interface LibraryFolder { id: string; name: string; parent: string | null; archived?: boolean }

/** Parent-before-child order, including all descendants when asked for a subtree. */
export function flattenLibraryFolders(folders: LibraryFolder[], parent: string | null = null, depth = 0): { folder: LibraryFolder; depth: number }[] {
  const rows: { folder: LibraryFolder; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (id: string | null, level: number) => {
    for (const folder of folders.filter((item) => item.parent === id && !item.archived)) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id); rows.push({ folder, depth: level }); visit(folder.id, level + 1);
    }
  };
  visit(parent, depth);
  return rows;
}

export function canMoveLibraryFolder(id: string, parent: string | null, folders: LibraryFolder[]): string | null {
  if (id === parent) return "A folder cannot contain itself.";
  const seen = new Set<string>();
  let current = parent;
  while (current && !seen.has(current)) {
    if (current === id) return "Choose a folder outside this folder’s subtree.";
    seen.add(current); current = folders.find((folder) => folder.id === current)?.parent ?? null;
  }
  if (parent && !folders.some((folder) => folder.id === parent && !folder.archived)) return "The destination folder is not active.";
  return null;
}

export function validateLibraryMove(destination: string | null, selection: KeeperMoveSelection, folders: LibraryFolder[]): string | null {
  const uniqueFolders = [...new Set(selection.folders)];
  const uniqueBookmarks = [...new Set(selection.bookmarks)];
  if (!uniqueFolders.length && !uniqueBookmarks.length) return "Select at least one bookmark or folder.";
  if (!destination && !folders.some((folder) => !folder.parent && !folder.archived) && !uniqueBookmarks.length) return null;
  for (const id of uniqueFolders) {
    const reason = canMoveLibraryFolder(id, destination, folders);
    if (reason) return reason;
  }
  return null;
}

/** Roots are moved; descendants follow automatically and bookmarks are not moved twice. */
export function planLibraryMove(destination: string | null, selection: KeeperMoveSelection, folders: LibraryFolder[], bookmarkFolders: Record<string, string | null>) {
  const error = validateLibraryMove(destination, selection, folders);
  if (error) throw new Error(error);
  const subtrees = new Map(selection.folders.map((id) => [id, new Set(flattenLibraryFolders(folders, id).map(({ folder }) => folder.id))]));
  const roots = [...new Set(selection.folders)].filter((id) => !selection.folders.some((other) => other !== id && subtrees.get(other)?.has(id)));
  const moved = new Set(roots.flatMap((id) => [...subtrees.get(id)!]));
  const folderMoves = roots.filter((id) => folders.find((folder) => folder.id === id)?.parent !== destination);
  const bookmarkMoves = [...new Set(selection.bookmarks)].filter((id) => !moved.has(bookmarkFolders[id] ?? "") && bookmarkFolders[id] !== destination);
  return { folderMoves, bookmarkMoves };
}

export function useLibrarySelection(rows: { id: string; kind: "bookmark" | "folder" }[]) {
  const [selected, setSelected] = useState<KeeperMoveSelection>({ bookmarks: [], folders: [] });
  const [anchor, setAnchor] = useState<string | null>(null);
  const rowKey = rows.map((row) => `${row.kind}:${row.id}`).join("\n");
  useEffect(() => {
    const available = new Set(rows.map((row) => row.id));
    setSelected((current) => {
      const next = { bookmarks: current.bookmarks.filter((id) => available.has(id)), folders: current.folders.filter((id) => available.has(id)) };
      return next.bookmarks.length === current.bookmarks.length && next.folders.length === current.folders.length ? current : next;
    });
  }, [rowKey]);
  const choose = (id: string, kind: "bookmark" | "folder", event: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }) => {
    if (event.shiftKey && anchor) {
      const start = rows.findIndex((row) => row.id === anchor); const end = rows.findIndex((row) => row.id === id);
      if (start >= 0 && end >= 0) {
        const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1);
        setSelected({ bookmarks: range.filter((row) => row.kind === "bookmark").map((row) => row.id), folders: range.filter((row) => row.kind === "folder").map((row) => row.id) });
        return;
      }
    }
    setSelected((current) => {
      const key = kind === "bookmark" ? "bookmarks" : "folders";
      const has = current[key].includes(id);
      return event.metaKey || event.ctrlKey ? { ...current, [key]: has ? current[key].filter((item) => item !== id) : [...current[key], id] } : { bookmarks: [], folders: [], [key]: [id] };
    });
    setAnchor(id);
  };
  const selectAll = () => setSelected({ bookmarks: rows.filter((row) => row.kind === "bookmark").map((row) => row.id), folders: rows.filter((row) => row.kind === "folder").map((row) => row.id) });
  const clear = () => { setSelected({ bookmarks: [], folders: [] }); setAnchor(null); };
  const forDrag = (id: string, kind: "bookmark" | "folder"): KeeperMoveSelection => {
    const key = kind === "bookmark" ? "bookmarks" : "folders";
    return selected[key].includes(id) ? selected : { bookmarks: kind === "bookmark" ? [id] : [], folders: kind === "folder" ? [id] : [] };
  };
  return { selected, choose, selectAll, clear, forDrag };
}
