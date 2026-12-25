import test from "node:test";
import { checkItemFields, inventoryData, normalizeCode, validateQuantity } from "../data.ts";
import { archivedCodeMatches, buildLocationTree, canArchiveLocation, canMoveLocation, codeMatches, descendantsOf, filterItems, locationPath, movePhoto, nextPhotoPosition, searchRank } from "../domain.ts";
import type { Host, ItemFields, ItemPhotoRow, ItemRow, LocationRow } from "../types.ts";

const at = (id: string, name: string, parent_id: string | null = null, archived = false): LocationRow => ({ id: id as LocationRow["id"], name, parent_id: parent_id as LocationRow["parent_id"], kind: "box", note: "", archived });
const item = (id: string, name: string, extra: Partial<ItemRow> = {}): ItemRow => ({ id: id as ItemRow["id"], name, description: "", quantity: 1, unit: "piece", location_id: null, code: null, note: "", created_by: "u" as ItemRow["created_by"], created_at: 1, edited_at: 1, archived: false, ...extra });

test("code normalization preserves meaningful zeroes and URL payloads as text", () => {
  if (normalizeCode("  0012300  ") !== "0012300") throw new Error("leading zeroes changed");
  if (normalizeCode(" https://example.test/?a=1 ") !== "https://example.test/?a=1") throw new Error("URL changed");
  if (normalizeCode("   ") !== "") throw new Error("blank code not empty");
  let refused = false;
  try { normalizeCode("bad\0code"); } catch { refused = true; }
  if (!refused) throw new Error("NUL accepted");
});

test("code matches are exact, active-only and duplicates remain candidates", () => {
  const rows = [item("b", "Second", { code: "001" }), item("a", "First", { code: "001" }), item("c", "Wrong", { code: "0001" }), item("d", "Archived", { code: "001", archived: true })];
  const matches = codeMatches(rows, " 001 ");
  if (matches.map((i) => i.name).join() !== "First,Second") throw new Error("wrong matches");
  if (archivedCodeMatches(rows, "001").length !== 1) throw new Error("archived-only lookup missing");
});

test("location paths, subtree filters and cycles are bounded", () => {
  const locations = [at("root", "Room"), at("shelf", "Shelf", "root"), at("box", "Box", "shelf"), at("orphan", "Orphan", "missing"), at("cycle", "Cycle", "cycle")];
  if (locationPath("box" as LocationRow["id"], locations).map((l) => l.name).join() !== "Room,Shelf,Box") throw new Error("wrong path");
  if (descendantsOf("root" as LocationRow["id"], locations).size !== 3) throw new Error("wrong subtree");
  const tree = buildLocationTree(locations);
  if (tree.length !== 3) throw new Error(`invalid/orphaned roots should remain repairable: ${tree.length}`);
  if (locationPath("cycle" as LocationRow["id"], locations).length !== 1) throw new Error("cycle did not terminate");
});

test("search ranks exact code and name before notes and supports filters/sorts", () => {
  const locations = [at("root", "Room"), at("box", "Box", "root")];
  const rows = [item("1", "Battery", { code: "123", note: "AA" }), item("2", "Spare batteries", { description: "AA cells", location_id: "box" as ItemRow["location_id"] }), item("3", "Charger", { note: "for batteries", quantity: 4 }), item("4", "Old battery", { code: "123", archived: true })];
  const found = filterItems(rows, locations, { text: "batter", location: null, subtree: true, unlocated: false, archived: false, sort: "name" });
  if (found.map((i) => i.id).join() !== "1,2,3") throw new Error(`bad ranking ${found.map((i) => i.id)}`);
  if (searchRank(rows[0]!, "123") !== 0) throw new Error("exact code not first");
  const subtree = filterItems(rows, locations, { text: "", location: "root" as LocationRow["id"], subtree: true, unlocated: false, archived: false, sort: "quantity" });
  if (subtree.map((i) => i.id).join() !== "2") throw new Error("subtree filter failed");
  const direct = filterItems(rows, locations, { text: "", location: "root" as LocationRow["id"], subtree: false, unlocated: false, archived: false, sort: "name" });
  if (direct.length !== 0) throw new Error("direct filter included descendant");
});

test("archive and move guards never allow recursive or cyclic changes", () => {
  const locations = [at("root", "Room"), at("box", "Box", "root"), at("old", "Old", null, true)];
  const rows = [item("1", "Thing", { location_id: "root" as ItemRow["location_id"] })];
  if (!canArchiveLocation(locations[0]!, locations, rows)?.includes("Move")) throw new Error("nonempty archive allowed");
  if (canArchiveLocation(locations[1]!, locations, []) !== null) throw new Error("empty archive refused");
  if (canMoveLocation("root" as LocationRow["id"], "box" as LocationRow["id"], locations)) throw new Error("descendant parent accepted");
  if (canMoveLocation("box" as LocationRow["id"], "old" as LocationRow["id"], locations)) throw new Error("archived parent accepted");
  if (!canMoveLocation("box" as LocationRow["id"], null, locations)) throw new Error("root move refused");
});

test("quantity validation and photo ordering keep numeric invariants", () => {
  validateQuantity(0);
  validateQuantity(-2, true);
  for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    let refused = false;
    try { validateQuantity(n); } catch { refused = true; }
    if (!refused) throw new Error(`quantity accepted: ${n}`);
  }
  const photo = (id: string, position: number): ItemPhotoRow => ({ id: id as ItemPhotoRow["id"], item_id: "i" as ItemPhotoRow["item_id"], name: id, kind: "image/jpeg", size: 1, file: null, position });
  const photos = [photo("b", 1024), photo("a", 0), photo("c", 2048)];
  if (nextPhotoPosition(photos) !== 3072) throw new Error("bad next position");
  if (movePhoto(photos, "b", -1).map((p) => p.id).join() !== "b,a,c") throw new Error("move earlier failed");
  if (movePhoto(photos, "a", -1).map((p) => p.id).join() !== "a,b,c") throw new Error("first moved out of bounds");
});

test("field checks trim names and keep description/note separate", () => {
  const fields: ItemFields = { name: "  Batteries ", description: "AA", quantity: 12, unit: " pack ", location_id: null, code: " 001 ", note: "Top drawer" };
  const checked = checkItemFields(fields);
  if (checked.name !== "Batteries" || checked.unit !== "pack" || checked.code !== "001" || checked.description !== "AA" || checked.note !== "Top drawer") throw new Error("normalization failed");
});

test("adapter sends only the requested additive delta even when the total is edited", async () => {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const current = item("i", "Batteries", { quantity: 4 });
  const host = {
    async call(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === "unpack.inventory") return { items: [current], locations: [], photos: [] };
      return current;
    },
  } as unknown as Host;
  const inventory = inventoryData(host);
  // The editor computes requestedTotal - displayedTotal; the transport only sees that delta.
  const requestedTotal = 10;
  await inventory.adjustQuantity(current, requestedTotal - current.quantity);
  const call = calls.find((c) => c.method === "unpack.item.quantity");
  if (!call || (call.params as { delta: number }).delta !== 6) throw new Error("wrong editor correction delta");
});
test("online adapter submits additive quantities and keeps immutable fields", async () => {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const current = item("i", "Batteries", { quantity: 4 });
  const snapshot = { items: [current], locations: [], photos: [] };
  const host = {
    async call(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === "unpack.inventory") return snapshot;
      return current;
    },
  } as unknown as Host;
  const inventory = inventoryData(host);
  await inventory.adjustQuantity(current, -1);
  const quantity = calls.at(-1);
  if (quantity?.method !== "unpack.item.quantity" || (quantity.params as { delta?: number }).delta !== -1) throw new Error("quantity was not additive");
  const inserted = await inventory.activeItems({ archived: false, skip: 0, count: 100 });
  if (inserted.next !== null || inserted.items.length !== 1) throw new Error("pagination failed");
  await inventory.updateItem(current, { name: "AA batteries", description: "", unit: "piece", location_id: null, code: null, note: "" });
  const update = calls.at(-1);
  const saved = (update?.params as { item: ItemRow }).item;
  if (update?.method !== "unpack.item.save" || saved.created_at !== current.created_at || saved.created_by !== current.created_by) throw new Error("ordinary update rewrote immutable fields");
});
