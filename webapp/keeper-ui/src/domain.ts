import { HostError } from "@twodb/app-kit/lib";
import type { BoardDetails, BoardSectionRow, BookmarkFolderRow, BookmarkQuery, BookmarkRow, BookmarkTagLinkRow, BookmarkTagRow, FolderId, PinRow } from "./types.ts";

export const URL_BYTES = 8_192;
export const TITLE_BYTES = 1_024;
export const NOTE_BYTES = 20_000;
export const NAME_BYTES = 512;
export const IMPORT_BYTES = 10 * 1024 * 1024;
export const PAGE_SIZE = 100;

function text(value: string, limit: number, label: string): string {
  if (new TextEncoder().encode(value).length > limit) throw new HostError("keeper.limit", `${label} is too long (at most ${limit.toLocaleString()} bytes).`);
  if (/\p{Cc}/u.test(value.replace(/[\n\r\t]/g, ""))) throw new HostError("keeper.invalid", `${label} contains a control character.`);
  return value;
}

export function checkedName(value: string, label = "Name"): string {
  const name = value.trim();
  if (!name) throw new HostError("keeper.invalid", `${label} is required.`);
  return text(name, NAME_BYTES, label);
}

export function checkedTitle(value: string): string { return text(value.trim(), TITLE_BYTES, "Title"); }
export function checkedNote(value: string): string { return text(value, NOTE_BYTES, "Note"); }

/** Preserve the user's URL apart from surrounding whitespace; canonicalization is server-only. */
export function checkedUrl(value: string): string {
  const raw = text(value.trim(), URL_BYTES, "URL");
  let url: URL;
  try { url = new URL(raw); } catch { throw new HostError("keeper.url_unsupported", "Enter a complete http:// or https:// URL."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new HostError("keeper.url_unsupported", "Only absolute HTTP(S) URLs without embedded credentials are supported.");
  }
  return raw;
}

export function checkedTags(values: string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of values) {
    const name = checkedName(value, "Tag");
    const key = name.toLocaleLowerCase();
    if (!seen.has(key)) { seen.add(key); tags.push(name); }
  }
  if (tags.length > 50) throw new HostError("keeper.limit", "Use at most 50 tags per item.");
  return tags;
}

export function displayTitle(row: Pick<BookmarkRow | PinRow, "title" | "resolved_title" | "url" | "note"> & { kind?: "link" | "note" }): string {
  if (row.title.trim()) return row.title.trim();
  if (row.resolved_title.trim()) return row.resolved_title.trim();
  if (row.kind === "note") return row.note.split(/\r?\n/, 1)[0]?.slice(0, 100) || "Untitled note";
  return hostOf(row.url) || row.url || "Untitled link";
}

export function hostOf(value: string): string {
  try { return new URL(value).hostname.replace(/^www\./, ""); } catch { return ""; }
}

export function sourceLabel(source: string): string {
  return source === "chrome" ? "Chrome" : source === "import" ? "Imported" : "Manual";
}

export function fetchLabel(state: string): string {
  return ({ pending: "Metadata pending", fetching: "Fetching metadata", ready: "Metadata ready", failed: "Metadata failed", stale: "Metadata stale", unsupported: "Metadata unavailable" } as Record<string, string>)[state] ?? state;
}

export function healthLabel(state: string): string {
  return ({ ok: "Link reachable", redirected: "Link redirects", dead: "Link may be dead", unchecked: "Health not checked", unknown: "Health unknown" } as Record<string, string>)[state] ?? state;
}

export function relativeTime(at: number | null | undefined, now = Date.now()): string {
  if (!at) return "Never";
  const seconds = Math.round((at - now) / 1000);
  const abs = Math.abs(seconds);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 60) return format.format(seconds, "second");
  if (abs < 3600) return format.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return format.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return format.format(Math.round(seconds / 86400), "day");
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(at);
}

export function fullTime(at: number | null | undefined): string {
  return at ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(at) : "Not yet";
}

export function byPlace<T extends { place: string; id: string }>(a: T, b: T): number {
  // Fractional indexes are ordered as UTF-8 bytes by Rust and SQLite. Locale
  // collation can reverse their relative case order (for example Zz vs a0).
  return (a.place < b.place ? -1 : a.place > b.place ? 1 : 0) || a.id.localeCompare(b.id);
}

export interface FolderTreeNode { folder: BookmarkFolderRow; children: FolderTreeNode[]; bookmarks: number }

/** Invalid/orphaned rows remain visible as roots so users can repair them. */
export function folderTree(folders: BookmarkFolderRow[], bookmarks: BookmarkRow[] = []): FolderTreeNode[] {
  const active = folders.filter((f) => !f.archived);
  const nodes = new Map(active.map((folder) => [folder.id as string, { folder, children: [], bookmarks: 0 } as FolderTreeNode]));
  const roots: FolderTreeNode[] = [];
  const wouldCycle = (folder: BookmarkFolderRow): boolean => {
    const seen = new Set<string>([folder.id]);
    let parent = folder.parent_id;
    while (parent) {
      if (seen.has(parent)) return true;
      seen.add(parent);
      parent = active.find((f) => f.id === parent)?.parent_id ?? null;
    }
    return false;
  };
  for (const folder of [...active].sort(byPlace)) {
    const node = nodes.get(folder.id)!;
    const parent = folder.parent_id && nodes.get(folder.parent_id);
    if (parent && !wouldCycle(folder)) parent.children.push(node);
    else roots.push(node);
  }
  const count = (node: FolderTreeNode): number => {
    node.bookmarks = bookmarks.filter((b) => !b.archived && b.folder_id === node.folder.id).length + node.children.reduce((sum, child) => sum + count(child), 0);
    return node.bookmarks;
  };
  roots.forEach(count);
  return roots;
}

export function flattenFolders(nodes: FolderTreeNode[], depth = 0): { folder: BookmarkFolderRow; depth: number; bookmarks: number }[] {
  return nodes.flatMap((node) => [{ folder: node.folder, depth, bookmarks: node.bookmarks }, ...flattenFolders(node.children, depth + 1)]);
}

export function descendantsOf(id: FolderId, folders: BookmarkFolderRow[]): Set<FolderId> {
  const result = new Set<FolderId>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parent_id && (folder.parent_id === id || result.has(folder.parent_id)) && !result.has(folder.id)) {
        result.add(folder.id);
        changed = true;
      }
    }
  }
  return result;
}

export function canMoveFolder(id: FolderId, parent: FolderId | null, folders: BookmarkFolderRow[]): string | null {
  if (id === parent) return "A folder cannot contain itself.";
  if (parent && descendantsOf(id, folders).has(parent)) return "Choose a folder outside this folder’s subtree.";
  if (parent && !folders.some((f) => f.id === parent && !f.archived)) return "The destination folder is not active.";
  return null;
}

export function folderPath(id: FolderId | null, folders: BookmarkFolderRow[]): BookmarkFolderRow[] {
  const path: BookmarkFolderRow[] = [];
  const seen = new Set<string>();
  let current = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    const folder = folders.find((f) => f.id === current);
    if (!folder) break;
    path.unshift(folder);
    current = folder.parent_id;
  }
  return path;
}

export function tagsFor(bookmark: BookmarkRow, tags: BookmarkTagRow[], links: BookmarkTagLinkRow[]): BookmarkTagRow[] {
  const ids = new Set(links.filter((link) => link.bookmark_id === bookmark.id).map((link) => link.tag_id));
  return tags.filter((tag) => ids.has(tag.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export function pinTags(pin: PinRow, board: BoardDetails): TagView[] {
  const ids = new Set(board.pin_tags.filter((link) => link.pin_id === pin.id).map((link) => link.tag_id));
  return board.tags.filter((tag) => ids.has(tag.id));
}
type TagView = { id: string; name: string; color: string };

export function filterBookmarks(bookmarks: BookmarkRow[], folders: BookmarkFolderRow[], tags: BookmarkTagRow[], links: BookmarkTagLinkRow[], query: BookmarkQuery): BookmarkRow[] {
  const text = query.text.trim().toLocaleLowerCase();
  const subtree = query.folder ? descendantsOf(query.folder, folders) : new Set<FolderId>();
  const filtered = bookmarks.filter((bookmark) => {
    if (bookmark.archived !== query.archived) return false;
    if (query.folder && !(query.recursive ? bookmark.folder_id === query.folder || subtree.has(bookmark.folder_id as FolderId) : bookmark.folder_id === query.folder)) return false;
    if (!query.folder && query.text === "" && query.recursive === false && bookmark.folder_id !== null) return false;
    if (query.source !== "all" && bookmark.source !== query.source) return false;
    const ownTags = tagsFor(bookmark, tags, links);
    if (query.tags.length && !query.tags.every((id) => ownTags.some((tag) => tag.id === id))) return false;
    if (!text) return true;
    const haystack = [bookmark.title, bookmark.resolved_title, bookmark.url, bookmark.note, ...ownTags.map((tag) => tag.name)].join("\n").toLocaleLowerCase();
    return text.split(/\s+/).every((word) => haystack.includes(word));
  });
  return filtered.sort((a, b) => {
    if (query.sort === "title") return displayTitle(a).localeCompare(displayTitle(b)) || a.id.localeCompare(b.id);
    if (query.sort === "url") return a.url.localeCompare(b.url) || a.id.localeCompare(b.id);
    if (query.sort === "place") return byPlace(a, b);
    return b.created_at - a.created_at || a.id.localeCompare(b.id);
  });
}

export interface PinFilter { text: string; section: string; tag: string; kind: "all" | "link" | "note"; archived: boolean }
export function filterPins(board: BoardDetails, filter: PinFilter): PinRow[] {
  const words = filter.text.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return board.items.filter((pin) => {
    if (pin.archived !== filter.archived) return false;
    if (filter.section === "unsectioned" && pin.section_id !== null) return false;
    if (filter.section && !["all", "unsectioned"].includes(filter.section) && pin.section_id !== filter.section) return false;
    if (filter.kind !== "all" && pin.kind !== filter.kind) return false;
    if (filter.tag && !pinTags(pin, board).some((tag) => tag.id === filter.tag)) return false;
    const haystack = [pin.title, pin.resolved_title, pin.url, pin.note, ...pinTags(pin, board).map((tag) => tag.name)].join("\n").toLocaleLowerCase();
    return words.every((word) => haystack.includes(word));
  }).sort(byPlace);
}

export function reorderIds<T extends { id: string }>(rows: T[], id: string, direction: -1 | 1): T[] {
  const index = rows.findIndex((row) => row.id === id);
  const destination = index + direction;
  if (index < 0 || destination < 0 || destination >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  return next;
}

export function placeAround<T extends { id: string; place: string }>(rows: T[], id: string, direction: -1 | 1): { before?: T["id"]; after?: T["id"] } {
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return {};
  const target = index + direction;
  const intent = target < 0 ? { before: rows[0]?.id } : target >= rows.length ? { after: rows.at(-1)?.id } : direction < 0 ? { before: rows[target]!.id } : { after: rows[target]!.id };
  // A visible adjacent row can already have the place the ordinary before/after
  // algorithm would choose (for example, equal places across sections). Probe
  // its farther neighbour so a boundary is never a silent no-op.
  if (intent.before) {
    const at = rows.findIndex((row) => row.id === intent.before);
    const next = placeBetween(rows[at - 1]?.place, rows[at]?.place);
    if (next !== rows[index]?.place) return intent;
    if (at > 0) return { before: rows[at - 1]!.id };
  }
  if (intent.after) {
    const at = rows.findIndex((row) => row.id === intent.after);
    const next = placeBetween(rows[at]?.place, rows[at + 1]?.place);
    if (next !== rows[index]?.place) return intent;
    if (at + 1 < rows.length) return { after: rows[at + 1]!.id };
  }
  return intent;
}

export function activeSections(board: BoardDetails): BoardSectionRow[] { return board.sections.filter((section) => !section.archived).sort(byPlace); }

const PLACE_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function placeParts(place: string): [string, string] | null {
  if (!place || ![...place].every((c) => PLACE_DIGITS.includes(c))) return null;
  const first = place.charCodeAt(0);
  const length = first >= 97 && first <= 122 ? first - 97 + 2 : first >= 65 && first <= 90 ? 90 - first + 2 : 0;
  if (place.length < length) return null;
  const integer = place.slice(0, length);
  const fraction = place.slice(length);
  if (integer[0] === "A" && /^A0*$/.test(integer)) return null;
  if (fraction.endsWith("0")) return null;
  return [integer, fraction];
}
function integerStep(integer: string, direction: -1 | 1): string | null {
  const chars = [...integer];
  for (let i = chars.length - 1; i > 0; i--) {
    const digit = PLACE_DIGITS.indexOf(chars[i]!) + direction;
    if (digit >= 0 && digit < PLACE_DIGITS.length) { chars[i] = PLACE_DIGITS[digit]!; return chars.join(""); }
    chars[i] = direction > 0 ? "0" : "z";
  }
  const head = chars[0]!.charCodeAt(0);
  if (direction > 0 && head === 122) return null;
  if (direction < 0 && head === 65) return null;
  if (direction > 0 && head === 90) return "a0";
  if (direction < 0 && head === 97) return "Zz";
  const next = head + direction;
  if (next < 65 || next > 122 || next === 91) return null;
  const length = next >= 97 ? next - 97 + 2 : 90 - next + 2;
  return String.fromCharCode(next) + (direction > 0 ? "0" : "z").repeat(length - 1);
}
function middle(lower: string, upper?: string): string {
  let out = "", a = lower, b = upper;
  for (;;) {
    const low = a ? PLACE_DIGITS.indexOf(a[0]!) : 0;
    const high = b ? PLACE_DIGITS.indexOf(b[0]!) : 62;
    if (high > low + 1) return out + PLACE_DIGITS[Math.floor((low + high) / 2)];
    if (high === low + 1 && b && b.length > 1) return out + PLACE_DIGITS[high];
    if (high === low + 1) b = undefined;
    out += PLACE_DIGITS[low];
    a = a.slice(1); b = b?.slice(1);
  }
}

function validPlace(place: string): boolean {
  return placeParts(place) !== null;
}

/** The same fractional places as twodb-order, so offline and online rows converge. */
export function placeBetween(lower?: string, upper?: string): string {
  if (lower && upper && lower >= upper) throw new HostError("keeper.conflict", "The list order changed. Refresh before reordering.");
  if (lower && !validPlace(lower) || upper && !validPlace(upper)) throw new HostError("keeper.conflict", "An ordering position is invalid. Refresh and try again.");
  let value: string | null;
  if (!lower && !upper) value = "a0";
  else if (!lower) {
    const [integer, fraction] = placeParts(upper!)!;
    value = fraction ? integer : integerStep(integer, -1);
    if (value && !placeParts(value)) value = null;
  } else if (!upper) {
    const [integer, fraction] = placeParts(lower)!;
    value = integerStep(integer, 1) ?? integer + middle(fraction);
  } else {
    const [ai, af] = placeParts(lower)!;
    const [bi, bf] = placeParts(upper)!;
    if (ai === bi) value = ai + middle(af, bf);
    else {
      const next = integerStep(ai, 1);
      value = next && next < upper ? next : ai + middle(af);
    }
  }
  if (!value || new TextEncoder().encode(value).length > 128 || !placeParts(value) || (lower && value <= lower) || (upper && value >= upper)) {
    throw new HostError("keeper.limit", "No compact fractional position is available. Refresh or compact the list before reordering; no change was sent.");
  }
  return value;
}

/** Resolve a before/after row intent against one current ordered section/folder. */
export function placeForIntent<T extends { id: string; place: string }>(rows: T[], intent: { before?: string; after?: string }): string {
  if (intent.before) {
    const index = rows.findIndex((row) => row.id === intent.before);
    if (index < 0) throw new HostError("keeper.conflict", "The pin/bookmark used as an ordering anchor is no longer in this list. Refresh and try again.");
    return placeBetween(rows[index - 1]?.place, rows[index]!.place);
  }
  if (intent.after) {
    const index = rows.findIndex((row) => row.id === intent.after);
    if (index < 0) throw new HostError("keeper.conflict", "The pin/bookmark used as an ordering anchor is no longer in this list. Refresh and try again.");
    return placeBetween(rows[index]!.place, rows[index + 1]?.place);
  }
  return placeBetween(rows.at(-1)?.place, undefined);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
}
