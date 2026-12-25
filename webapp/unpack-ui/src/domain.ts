import { MAX_DEPTH, PHOTO_GAP } from "./data.ts";
import type { ItemPhotoRow, ItemRow, ItemSort, LocationId, LocationRow } from "./types.ts";

export interface LocationNode {
  location: LocationRow;
  depth: number;
  children: LocationNode[];
}

export interface ItemFilters {
  text: string;
  location: LocationId | null;
  subtree: boolean;
  unlocated: boolean;
  archived: boolean;
  sort: ItemSort;
}

export const DEFAULT_FILTERS: ItemFilters = { text: "", location: null, subtree: true, unlocated: false, archived: false, sort: "name" };

export const fold = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase();

export function compareLocations(a: LocationRow, b: LocationRow): number {
  return fold(a.name).localeCompare(fold(b.name)) || a.id.localeCompare(b.id);
}

/** Bounded walks make malformed synced graphs recoverable instead of recursive traps. */
export function locationPath(id: LocationId | null, all: LocationRow[]): LocationRow[] {
  if (!id) return [];
  const byId = new Map(all.map((l) => [l.id, l]));
  const path: LocationRow[] = [];
  const seen = new Set<LocationId>();
  let current: LocationId | null = id;
  while (current && path.length < MAX_DEPTH && !seen.has(current)) {
    seen.add(current);
    const found: LocationRow | undefined = byId.get(current);
    if (!found) break;
    path.unshift(found);
    current = found.parent_id;
  }
  return path;
}

export function pathLabel(id: LocationId | null, all: LocationRow[]): string {
  if (!id) return "Unlocated";
  const path = locationPath(id, all);
  return path.length ? path.map((l) => l.name).join(" / ") : "Unknown location";
}

export function descendantsOf(id: LocationId, all: LocationRow[]): Set<LocationId> {
  const found = new Set<LocationId>([id]);
  // An edge scan per level avoids recursion and remains bounded even for malformed rows.
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let added = false;
    for (const location of all) {
      if (location.parent_id && found.has(location.parent_id) && !found.has(location.id)) {
        found.add(location.id);
        added = true;
      }
    }
    if (!added) break;
  }
  return found;
}

export function buildLocationTree(all: LocationRow[]): LocationNode[] {
  const children = new Map<LocationId | null, LocationRow[]>();
  for (const location of all) {
    const siblings = children.get(location.parent_id) ?? [];
    siblings.push(location);
    children.set(location.parent_id, siblings);
  }
  for (const siblings of children.values()) siblings.sort(compareLocations);
  const visiting = new Set<LocationId>();
  const make = (location: LocationRow, depth: number): LocationNode => {
    if (depth >= MAX_DEPTH || visiting.has(location.id)) return { location, depth, children: [] };
    visiting.add(location.id);
    const result = { location, depth, children: (children.get(location.id) ?? []).map((child) => make(child, depth + 1)) };
    visiting.delete(location.id);
    return result;
  };
  const roots = children.get(null) ?? [];
  const tree = roots.map((root) => make(root, 0));
  const reached = new Set<LocationId>();
  const mark = (nodes: LocationNode[]) => nodes.forEach((n) => (reached.add(n.location.id), mark(n.children)));
  mark(tree);
  // An orphaned/cyclic location is still visible and can be repaired by the user.
  return [...tree, ...all.filter((l) => !reached.has(l.id)).sort(compareLocations).map((l) => ({ location: l, depth: 0, children: [] }))];
}

export function flattenTree(nodes: LocationNode[]): { location: LocationRow; depth: number }[] {
  return nodes.flatMap((node) => [{ location: node.location, depth: node.depth }, ...flattenTree(node.children)]);
}

export function searchRank(item: ItemRow, raw: string): number | null {
  const query = fold(raw);
  if (!query) return 0;
  if (item.code?.trim() === raw.trim()) return 0;
  const name = fold(item.name);
  if (name === query) return 1;
  if (name.startsWith(query)) return 2;
  if (name.includes(query)) return 3;
  if (fold(item.description).includes(query)) return 4;
  if (fold(item.note).includes(query)) return 5;
  if (fold(item.code ?? "").includes(query)) return 6;
  return null;
}

export function filterItems(items: ItemRow[], locations: LocationRow[], filters: ItemFilters): ItemRow[] {
  const allowed = filters.location ? descendantsOf(filters.location, locations) : null;
  const exactLocation = filters.location && !filters.subtree;
  const ranked = items.flatMap((item) => {
    if (item.archived !== filters.archived) return [];
    if (filters.unlocated && item.location_id !== null) return [];
    if (allowed && !filters.unlocated && (!item.location_id || (exactLocation ? item.location_id !== filters.location : !allowed.has(item.location_id)))) return [];
    const rank = searchRank(item, filters.text);
    return rank === null ? [] : [{ item, rank }];
  });
  return ranked
    .sort((a, b) => {
      if (filters.text && a.rank !== b.rank) return a.rank - b.rank;
      if (filters.sort === "edited") return b.item.edited_at - a.item.edited_at || fold(a.item.name).localeCompare(fold(b.item.name)) || a.item.id.localeCompare(b.item.id);
      if (filters.sort === "quantity") return b.item.quantity - a.item.quantity || fold(a.item.name).localeCompare(fold(b.item.name)) || a.item.id.localeCompare(b.item.id);
      return fold(a.item.name).localeCompare(fold(b.item.name)) || a.item.id.localeCompare(b.item.id);
    })
    .map(({ item }) => item);
}

export function codeMatches(items: ItemRow[], code: string): ItemRow[] {
  const wanted = code.trim();
  return items.filter((i) => !i.archived && i.code === wanted).sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id.localeCompare(b.id));
}

export function archivedCodeMatches(items: ItemRow[], code: string): ItemRow[] {
  return items.filter((i) => i.archived && i.code === code.trim());
}

export function canArchiveLocation(location: LocationRow, locations: LocationRow[], items: ItemRow[]): string | null {
  const children = locations.filter((l) => !l.archived && l.parent_id === location.id);
  const direct = items.filter((i) => !i.archived && i.location_id === location.id);
  if (children.length && direct.length) return `Move ${direct.length} direct ${direct.length === 1 ? "item" : "items"} and ${children.length} child ${children.length === 1 ? "location" : "locations"} first.`;
  if (children.length) return `Move or archive ${children.length} active child ${children.length === 1 ? "location" : "locations"} first. Nothing is archived recursively.`;
  if (direct.length) return `Move ${direct.length} active direct ${direct.length === 1 ? "item" : "items"} to another location first.`;
  return null;
}

export function canMoveLocation(id: LocationId, parent: LocationId | null, all: LocationRow[]): boolean {
  if (id === parent) return false;
  if (parent && descendantsOf(id, all).has(parent)) return false;
  const destination = parent ? all.find((l) => l.id === parent) : null;
  if (parent && (!destination || destination.archived)) return false;
  const path = locationPath(parent, all);
  return path.length < MAX_DEPTH;
}

export function restoreItemProblem(item: ItemRow, locations: LocationRow[]): string | null {
  if (!item.location_id) return null;
  const location = locations.find((l) => l.id === item.location_id);
  return !location || location.archived ? "Choose an active location before restoring this item." : null;
}

export function restoreLocationProblem(location: LocationRow, locations: LocationRow[]): string | null {
  if (!location.parent_id) return null;
  const parent = locations.find((l) => l.id === location.parent_id);
  return !parent || parent.archived ? "Choose an active parent before restoring this location." : null;
}

export function sortedPhotos<T extends ItemPhotoRow>(photos: T[]): T[] {
  return [...photos].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

export function nextPhotoPosition(photos: ItemPhotoRow[]): number {
  return Math.min(1_000_000, Math.max(-PHOTO_GAP, ...photos.map((p) => p.position)) + PHOTO_GAP);
}

export function movePhoto(photos: ItemPhotoRow[], id: string, direction: -1 | 1): ItemPhotoRow[] {
  const ordered = sortedPhotos(photos);
  const from = ordered.findIndex((p) => p.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ordered.length) return ordered;
  const [photo] = ordered.splice(from, 1);
  if (photo) ordered.splice(to, 0, photo);
  return ordered;
}

export function locationCounts(locations: LocationRow[], items: ItemRow[]): Map<LocationId, { direct: number; subtree: number }> {
  const result = new Map<LocationId, { direct: number; subtree: number }>();
  const active = items.filter((i) => !i.archived);
  for (const location of locations) {
    const below = descendantsOf(location.id, locations);
    result.set(location.id, { direct: active.filter((i) => i.location_id === location.id).length, subtree: active.filter((i) => i.location_id && below.has(i.location_id)).length });
  }
  return result;
}
