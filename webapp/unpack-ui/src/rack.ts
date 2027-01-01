import { newId } from "@twodb/app-kit/lib";
import { createRackSpec, duplicateRackSpec, extractRackPartitions, normalizeRackSpec, type RackSpec } from "@twodb/blocks/rack";
import { descendantsOf } from "./domain.ts";
import type { InventoryData, LocationId, LocationRow } from "./types.ts";

export { duplicateRackSpec };

export function parseRackSpec(raw: string | null | undefined): RackSpec | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RackSpec>;
    if (!parsed || !Array.isArray(parsed.columns) || !parsed.columns.length) return null;
    return normalizeRackSpec(parsed);
  } catch {
    return null;
  }
}

export function rackStats(spec: RackSpec) {
  const partitions = extractRackPartitions(spec);
  const rows = spec.columns.reduce((sum, col) => sum + col.rows.length, 0);
  const drawers = partitions.filter((entry) => entry.isDrawer).length;
  return { shelves: spec.columns.length, rows, partitions: partitions.length, drawers };
}

export function rackPrefixFromName(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9\s]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return words.slice(0, 4).map((word) => word[0]).join("");
  const compact = (words[0] ?? "").replace(/[^A-Z0-9]/g, "");
  return compact.slice(0, 4) || "RK";
}

export function defaultRackSpec(name = ""): RackSpec {
  return createRackSpec({ idPrefix: rackPrefixFromName(name) });
}

export function uniqueRackPrefix(name: string, existingLocations: LocationRow[]): string {
  const used = new Set<string>();
  for (const loc of existingLocations) {
    const parsed = parseRackSpec(loc.details.rack);
    if (parsed?.idPrefix) used.add(parsed.idPrefix.toUpperCase());
  }
  const base = rackPrefixFromName(name);
  if (!used.has(base)) return base;
  const stem = base.slice(0, 3) || "RK";
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem}${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${stem}${Date.now().toString(36).slice(-2).toUpperCase()}`;
}

export function duplicateRackName(name: string, siblings: LocationRow[]): string {
  const base = name.trim().replace(/\s+\(copy(?:\s+\d+)?\)$/i, "") || "Rack";
  const used = new Set(siblings.map((loc) => loc.name.trim().toLowerCase()));
  const first = `${base} (copy)`;
  if (!used.has(first.toLowerCase())) return first;
  for (let n = 2; n < 1000; n++) {
    const next = `${base} (copy ${n})`;
    if (!used.has(next.toLowerCase())) return next;
  }
  return `${base} (copy ${Date.now()})`;
}

export function nextChildKind(parentKind: string | null | undefined): string {
  if (parentKind === "room") return "rack";
  if (parentKind === "rack") return "shelf";
  if (parentKind === "shelf") return "row";
  if (parentKind === "row") return "partition";
  return "room";
}

function slotBaseKey(rackNode: string): string {
  return rackNode.replace(/^[PDpd]/, "");
}

export interface RackSyncPlan {
  save: LocationRow[];
  remove: LocationId[];
}

/**
 * Reconciles a RackSpec into Unpack's LocationRow tree (Rack -> Shelf -> Row -> Partition)
 * while preserving existing LocationRow IDs so items stored in partitions stay attached.
 */
export function planRackSync(rack: LocationRow, spec: RackSpec, existingLocations: LocationRow[]): RackSyncPlan {
  const normalized = normalizeRackSpec(spec);
  const subtree = descendantsOf(rack.id, existingLocations);
  subtree.delete(rack.id);

  const existingByNode = new Map<string, LocationRow>();
  const existingPartitionByBase = new Map<string, LocationRow>();
  const managedIds = new Set<LocationId>();

  for (const loc of existingLocations) {
    if (!subtree.has(loc.id)) continue;
    const nodeId = loc.details.rack_node?.trim();
    if (!nodeId) continue;
    existingByNode.set(nodeId, loc);
    managedIds.add(loc.id);
    if (loc.kind === "partition") {
      existingPartitionByBase.set(slotBaseKey(nodeId), loc);
    }
  }

  const rackRow: LocationRow = {
    ...rack,
    kind: "rack",
    details: { ...rack.details, rack: JSON.stringify(normalized) },
  };

  const entriesByPartId = new Map(extractRackPartitions(normalized).map((entry) => [entry.id, entry]));
  const save: LocationRow[] = [rackRow];
  const kept = new Set<LocationId>();

  const makeRow = (
    existing: LocationRow | undefined,
    parentId: LocationId,
    kind: "shelf" | "row" | "partition",
    defaultName: string,
    defaultDescription: string,
    rackNode: string,
  ): LocationRow => {
    if (existing) {
      kept.add(existing.id);
      return {
        ...existing,
        parent_id: parentId,
        kind,
        details: { ...existing.details, rack_node: rackNode },
      };
    }
    return {
      id: newId<"LocationRow">(),
      name: defaultName,
      parent_id: parentId,
      kind,
      note: "",
      photo: null,
      details: { description: defaultDescription, color: null, code: null, rack_node: rackNode },
    };
  };

  normalized.columns.forEach((col, cIdx) => {
    const shelf = makeRow(
      existingByNode.get(col.id),
      rackRow.id,
      "shelf",
      `Shelf ${cIdx + 1}`,
      `${col.rows.length} ${col.rows.length === 1 ? "row" : "rows"}`,
      col.id,
    );
    save.push(shelf);

    col.rows.forEach((row, rIdx) => {
      const rowPlace = makeRow(
        existingByNode.get(row.id),
        shelf.id,
        "row",
        `Row ${rIdx + 1}`,
        row.drawer ? "Full-width drawer" : `${row.partitions.length} ${row.partitions.length === 1 ? "partition" : "partitions"}`,
        row.id,
      );
      save.push(rowPlace);

      row.partitions.forEach((part) => {
        const entry = entriesByPartId.get(part.id);
        const existingPart = existingByNode.get(part.id) ?? existingPartitionByBase.get(slotBaseKey(part.id));
        const defaultName = part.id;
        const defaultDescription = entry ? entry.code : "";
        const partPlace = makeRow(existingPart, rowPlace.id, "partition", defaultName, defaultDescription, part.id);
        save.push(partPlace);
      });
    });
  });

  // Delete removed nodes deepest-first (partitions -> rows -> shelves) so parent deletions never orphan children.
  const depthRank = (kind: string) => (kind === "partition" ? 0 : kind === "row" ? 1 : 2);
  const remove = [...managedIds]
    .filter((id) => !kept.has(id))
    .map((id) => existingLocations.find((loc) => loc.id === id)!)
    .filter(Boolean)
    .sort((a, b) => depthRank(a.kind) - depthRank(b.kind))
    .map((loc) => loc.id);

  return { save, remove };
}

export async function syncRackLocations(
  data: Pick<InventoryData, "saveLocation" | "deleteLocation">,
  rack: LocationRow,
  spec: RackSpec,
  existingLocations: LocationRow[],
): Promise<LocationRow> {
  const { save, remove } = planRackSync(rack, spec, existingLocations);
  let savedRack = rack;
  for (let i = 0; i < save.length; i++) {
    const saved = await data.saveLocation(save[i]!);
    if (i === 0) savedRack = saved;
  }
  for (const id of remove) {
    await data.deleteLocation(id, true);
  }
  return savedRack;
}
