import { MAX_DEPTH, MAX_SCAN_ENTRIES, PHOTO_GAP, WEDGE_INTERVAL, WEDGE_MIN_LENGTH, detailsOf } from "./data.ts";
import type { ActivityRow, CodeMatches, ItemPhotoRow, ItemRow, ItemSort, LocationId, LocationRow } from "./types.ts";

export interface LocationNode { location: LocationRow; depth: number; children: LocationNode[] }
export interface ItemFilters {
  text: string; location: LocationId | null; subtree: boolean; unlocated: boolean; archived: boolean; sort: ItemSort;
  category?: string; tag?: string; favorite?: boolean; low?: boolean; unlabeled?: boolean;
}
export const DEFAULT_FILTERS: ItemFilters = { text: "", location: null, subtree: true, unlocated: false, archived: false, sort: "name" };
export function filtersFrom(query: URLSearchParams): ItemFilters {
  const rawSort = query.get("sort"), sort: ItemSort = rawSort === "updated" ? "edited" : rawSort === "created" || rawSort === "edited" || rawSort === "quantity" || rawSort === "value" ? rawSort : "name";
  return { ...DEFAULT_FILTERS, text: query.get("q") ?? "", category: query.get("category") ?? undefined, tag: query.get("tag") ?? undefined,
    location: (query.get("location") ?? query.get("locationId")) as LocationId | null, subtree: query.get("direct") !== "1", unlocated: query.get("unplaced") === "1",
    favorite: query.get("favorite") === "1", low: query.get("low") === "1", unlabeled: query.get("unlabeled") === "1", sort };
}
/** A native app has no public workspace route. The old standalone /unpack address forwards to the hub. */
export const itemPrintUrl = (server: string | undefined, origin: string, base: string, native: boolean, code: string) => {
  const root = `${server ?? origin}${base.replace(/\/$/, "")}`;
  return `${native ? `${server ?? origin}/unpack` : root}/c/${encodeURIComponent(code)}`;
};
export const fold = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase();
export const compareLocations = (a: LocationRow, b: LocationRow) => fold(a.name).localeCompare(fold(b.name)) || a.id.localeCompare(b.id);
export const displayCode = (code: string) => /^[0-9A-Z]{6}$/.test(code) ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
/** Decimal stock is derived only at presentation/action boundaries; persisted values stay integer thousandths. */
export const millstock = (item: Pick<ItemRow, "quantity" | "quantity_milli">) => item.quantity * 1000 + (item.quantity_milli ?? 0);
export const stockUnits = (item: Pick<ItemRow, "quantity" | "quantity_milli">) => millstock(item) / 1000;
export const formatQty = (milli: number) => (milli / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 });
export const formatMoney = (milli: number | null | undefined) => milli == null ? "—" : (milli / 1000).toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 3 });
/** Matches the core: stock at the threshold is low. */
export const lowStock = (item: ItemRow) => detailsOf(item).min_quantity_milli != null && millstock(item) <= detailsOf(item).min_quantity_milli!;
export const timeAgo = (timestamp: number) => {
  const seconds = (timestamp - Date.now()) / 1000, abs = Math.abs(seconds);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), "day");
  return new Date(timestamp).toLocaleDateString();
};
export function normalizeCode(code: string): string {
  const value = code.trim();
  if (new TextEncoder().encode(value).length > 4096 || /\p{Cc}/u.test(value)) throw new Error("Codes must be at most 4,096 bytes without control characters.");
  return value;
}
export function parseDecimalMilli(text: string, allowNegative = false): number {
  if (!/^-?\d+(?:\.\d{0,3})?$/.test(text.trim())) throw new Error("Enter a decimal number with at most three fractional digits.");
  const negative = text.trim().startsWith("-");
  if (negative && !allowNegative) throw new Error("That number cannot be negative.");
  const [whole = "0", fraction = ""] = text.trim().replace(/^-/, "").split(".");
  const value = Number(whole) * 1000 + Number(fraction.padEnd(3, "0") || 0);
  if (!Number.isSafeInteger(value)) throw new Error("That number is outside the safe editing range.");
  return negative ? -value : value;
}
export function decimalText(milli: number | null): string { return milli == null ? "" : String(milli / 1000) }

export function locationPath(id: LocationId | null, all: LocationRow[]): LocationRow[] {
  if (!id) return [];
  const byId = new Map(all.map((l) => [l.id, l])), path: LocationRow[] = [], seen = new Set<LocationId>();
  let current: LocationId | null = id;
  while (current && path.length < MAX_DEPTH && !seen.has(current)) {
    seen.add(current);
    const found = byId.get(current);
    if (!found) break;
    path.unshift(found); current = found.parent_id;
  }
  return path;
}
export const pathLabel = (id: LocationId | null, all: LocationRow[]) => !id ? "Unplaced" : locationPath(id, all).map((l) => l.name).join(" › ") || "Unknown place";
export function descendantsOf(id: LocationId, all: LocationRow[]): Set<LocationId> {
  const found = new Set<LocationId>([id]);
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let added = false;
    for (const location of all) if (location.parent_id && found.has(location.parent_id) && !found.has(location.id)) { found.add(location.id); added = true; }
    if (!added) break;
  }
  return found;
}
export function buildLocationTree(all: LocationRow[]): LocationNode[] {
  const children = new Map<LocationId | null, LocationRow[]>();
  for (const location of all) { const list = children.get(location.parent_id) ?? []; list.push(location); children.set(location.parent_id, list); }
  for (const list of children.values()) list.sort(compareLocations);
  const visiting = new Set<LocationId>(), reached = new Set<LocationId>();
  const make = (location: LocationRow, depth: number): LocationNode => {
    reached.add(location.id);
    if (depth >= MAX_DEPTH || visiting.has(location.id)) return { location, depth, children: [] };
    visiting.add(location.id);
    const result = { location, depth, children: (children.get(location.id) ?? []).map((child) => make(child, depth + 1)) };
    visiting.delete(location.id); return result;
  };
  const tree = (children.get(null) ?? []).map((root) => make(root, 0));
  // Orphans and cyclic rows remain visible and repairable instead of disappearing.
  return [...tree, ...all.filter((l) => !reached.has(l.id)).sort(compareLocations).map((l) => ({ location: l, depth: 0, children: [] }))];
}
export const flattenTree = (nodes: LocationNode[]): { location: LocationRow; depth: number }[] => nodes.flatMap((n) => [{ location: n.location, depth: n.depth }, ...flattenTree(n.children)]);
export function filterTree(all: LocationRow[], query: string): LocationNode[] {
  const q = fold(query); if (!q) return buildLocationTree(all);
  const match = new Set(all.filter((l) => fold(`${l.name} ${l.kind} ${l.details.description} ${l.details.code ?? ""}`).includes(q)).map((l) => l.id));
  for (const l of all) if (match.has(l.id)) for (const parent of locationPath(l.parent_id, all)) match.add(parent.id);
  return flattenTree(buildLocationTree(all.filter((l) => match.has(l.id)))).length ? buildLocationTree(all.filter((l) => match.has(l.id))) : [];
}
export function canMoveLocation(id: LocationId, parent: LocationId | null, all: LocationRow[]): boolean {
  if (id === parent || (parent && descendantsOf(id, all).has(parent))) return false;
  const destination = parent ? all.find((l) => l.id === parent) : null;
  return (!parent || (!!destination && !destination.archived)) && locationPath(parent, all).length < MAX_DEPTH;
}
export function canArchiveLocation(location: LocationRow, locations: LocationRow[], items: ItemRow[]): string | null {
  const children = locations.filter((l) => !l.archived && l.parent_id === location.id), direct = items.filter((i) => !i.archived && i.location_id === location.id);
  if (children.length || direct.length) return `Move or archive ${direct.length} direct item(s) and ${children.length} child place(s) first. Archiving is never recursive.`;
  return null;
}
export const restoreItemProblem = (item: ItemRow, locations: LocationRow[]) => item.location_id && locations.find((l) => l.id === item.location_id)?.archived ? "Choose an active place before restoring." : null;
export const restoreLocationProblem = (location: LocationRow, locations: LocationRow[]) => location.parent_id && locations.find((l) => l.id === location.parent_id)?.archived ? "Choose an active parent before restoring." : null;

export function searchRank(item: ItemRow, raw: string): number | null {
  const query = fold(raw); if (!query) return 0;
  const d = detailsOf(item), name = fold(item.name);
  if (item.code === raw.trim() || d.label === raw.trim() || d.barcodes.includes(raw.trim())) return 0;
  if (name === query) return 1;
  if (name.startsWith(query)) return 2;
  const fields = [name, item.description, d.mpn, d.manufacturer, d.supplier, d.category, ...d.tags, ...d.barcodes, ...Object.entries(d.specs).flat(), item.note, item.code ?? "", d.label ?? ""];
  const at = fields.findIndex((v) => fold(v).includes(query));
  return at < 0 ? null : 3 + at;
}
export function filterItems(items: ItemRow[], locations: LocationRow[], filters: ItemFilters): ItemRow[] {
  const allowed = filters.location ? descendantsOf(filters.location, locations) : null;
  return items.flatMap((item) => {
    const d = detailsOf(item);
    if (item.archived !== filters.archived || (filters.unlocated && item.location_id !== null)) return [];
    if (allowed && !filters.unlocated && (!item.location_id || (filters.subtree ? !allowed.has(item.location_id) : item.location_id !== filters.location))) return [];
    if (filters.category && d.category !== filters.category || filters.tag && !d.tags.includes(filters.tag)) return [];
    if (filters.favorite && !d.favorite || filters.low && !lowStock(item) || filters.unlabeled && (d.label ?? item.code)) return [];
    const rank = searchRank(item, filters.text); return rank === null ? [] : [{ item, rank }];
  }).sort((a, b) => {
    if (filters.text && a.rank !== b.rank) return a.rank - b.rank;
    if (filters.sort === "edited") return b.item.edited_at - a.item.edited_at;
    if (filters.sort === "created") return b.item.created_at - a.item.created_at;
    if (filters.sort === "quantity") return millstock(a.item) - millstock(b.item);
    if (filters.sort === "value") return (detailsOf(b.item).unit_cost_milli ?? 0) * stockUnits(b.item) - (detailsOf(a.item).unit_cost_milli ?? 0) * stockUnits(a.item);
    return fold(a.item.name).localeCompare(fold(b.item.name)) || a.item.id.localeCompare(b.item.id);
  }).map(({ item }) => item);
}
export function codeMatches(items: ItemRow[], code: string): ItemRow[] {
  const raw = normalizeCode(code);
  return items.filter((i) => !i.archived && (i.code === raw || detailsOf(i).label === raw || detailsOf(i).barcodes.includes(raw))).sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
}
export const sortedPhotos = <T extends ItemPhotoRow>(photos: T[]): T[] => [...photos].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
export const nextPhotoPosition = (photos: ItemPhotoRow[]) => Math.min(1_000_000, Math.max(-PHOTO_GAP, ...photos.map((p) => p.position)) + PHOTO_GAP);
export function movePhoto(photos: ItemPhotoRow[], id: string, direction: -1 | 1): ItemPhotoRow[] {
  const ordered = sortedPhotos(photos), from = ordered.findIndex((p) => p.id === id), to = from + direction;
  if (from < 0 || to < 0 || to >= ordered.length) return ordered;
  const [photo] = ordered.splice(from, 1); if (photo) ordered.splice(to, 0, photo); return ordered;
}
export function locationCounts(locations: LocationRow[], items: ItemRow[]) {
  const active = items.filter((i) => !i.archived), result = new Map<LocationId, { direct: number; subtree: number }>();
  for (const l of locations) { const below = descendantsOf(l.id, locations); result.set(l.id, { direct: active.filter((i) => i.location_id === l.id).length, subtree: active.filter((i) => i.location_id && below.has(i.location_id)).length }); }
  return result;
}

// Scanner session reducer: newest first, bounded, with one reversible operation per entry.
export type ScanMode = "lookup" | "putaway" | "stockIn" | "stockOut";
export type ScanUndo = { kind: "quantity"; item: string; deltaMilli: number; reason: string } | { kind: "move"; items: string[]; location: string | null };
export interface ScanEntry { id: number; raw: string; at: number; status: "pending" | "done" | "error"; text?: string; undo?: ScanUndo; matches?: CodeMatches }
export const scanReducer = (entries: ScanEntry[], action: { type: "add"; entry: ScanEntry } | { type: "patch"; id: number; patch: Partial<ScanEntry> } | { type: "clear" }): ScanEntry[] =>
  action.type === "clear" ? [] : action.type === "add" ? [action.entry, ...entries].slice(0, MAX_SCAN_ENTRIES) : entries.map((e) => e.id === action.id ? { ...e, ...action.patch } : e);
export function nextScanUndo(mode: ScanMode, item: ItemRow, target: LocationId | null): ScanUndo | { error: string } | null {
  if (mode === "lookup") return null;
  if (mode === "putaway") return target ? item.location_id === target ? { error: "Already in this place." } : { kind: "move", items: [item.id], location: item.location_id } : { error: "Scan a place label first." };
  if (mode === "stockOut" && millstock(item) < 1000) return { error: "Not enough stock to take one." };
  return { kind: "quantity", item: item.id, deltaMilli: mode === "stockIn" ? -1000 : 1000, reason: mode === "stockIn" ? "scan undo" : "scan out undo" };
}
export function wedgeKey(buffer: string, key: string, interval: number): { buffer: string; scan?: string } {
  if (interval > WEDGE_INTERVAL) buffer = "";
  if (key === "Enter") return { buffer: "", ...(buffer.length >= WEDGE_MIN_LENGTH ? { scan: buffer } : {}) };
  return { buffer: key.length === 1 ? buffer + key : buffer };
}
export function groupActivity(entries: ActivityRow[], now = new Date()) {
  const groups: { key: string; label: string; entries: ActivityRow[] }[] = [];
  for (const entry of entries) {
    const date = new Date(entry.created_at), key = date.toDateString(), last = groups.at(-1);
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
    const label = days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
    if (last?.key === key) last.entries.push(entry); else groups.push({ key, label, entries: [entry] });
  }
  return groups;
}
export function activityText(row: ActivityRow): string {
  try { const detail = JSON.parse(row.detail) as Record<string, unknown>; return Object.entries(detail).map(([k, v]) => `${k.replaceAll("_", " ")}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · "); }
  catch { return row.detail; }
}
