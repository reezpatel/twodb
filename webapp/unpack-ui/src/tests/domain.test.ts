import test from "node:test";
import assert from "node:assert/strict";
import { inventoryData } from "../data.ts";
import { blankItem, blankLocation } from "../data.ts";
import { buildLocationTree, canMoveLocation, codeMatches, descendantsOf, filterItems, filtersFrom, filterTree, flattenTree, groupActivity, itemPrintUrl, locationPath, lowStock, millstock, movePhoto, nextPhotoPosition, nextScanUndo, normalizeCode, parseDecimalMilli, scanReducer, searchRank, stockUnits, wedgeKey, type ScanEntry } from "../domain.ts";
import { layoutById, perPage, printPageCount, printPages, DEFAULT_PRINT } from "../print.ts";
import { defaultRackSpec, duplicateRackName, duplicateRackSpec, planRackSync, uniqueRackPrefix } from "../rack.ts";
import type { ActivityRow, Host, ItemPhotoRow, ItemRow, LocationRow } from "../types.ts";

const at = (id: string, name: string, parent_id: string | null = null): LocationRow => ({ ...blankLocation(parent_id), id: id as LocationRow["id"], name, kind: "box" });
const item = (id: string, name: string, extra: Partial<ItemRow> = {}): ItemRow => ({ ...blankItem(), id: id as ItemRow["id"], name, quantity: 1, ...extra, details: { ...blankItem().details, ...extra.details } });
const inventory = { items: [], locations: [], photos: [], labels: [], batches: [], activity: [] };

test("legacy filter/sort parameters and unplaced transitions stay unambiguous", () => {
  assert.equal(filtersFrom(new URLSearchParams("locationId=root&sort=updated")).location, "root");
  assert.equal(filtersFrom(new URLSearchParams("sort=updated")).sort, "edited");
  assert.equal(filtersFrom(new URLSearchParams("sort=created")).sort, "created");
  assert.equal(filtersFrom(new URLSearchParams("sort=unknown")).sort, "name");
  const locations = [at("root", "Room"), at("box", "Box", "root")], rows = [item("1", "Unplaced"), item("2", "Nested", { location_id: "box" as ItemRow["location_id"] })];
  const filters = filtersFrom(new URLSearchParams("locationId=root&sort=quantity"));
  assert.deepEqual(filterItems(rows, locations, filters).map((i) => i.id), ["2"]);
});

test("printed native links resolve through the public hub compatibility route", () => {
  assert.equal(itemPrintUrl("https://twodb.example", "http://tauri.localhost", "", true, "K7QM2X"), "https://twodb.example/unpack/c/K7QM2X");
  assert.equal(itemPrintUrl(undefined, "https://app.example", "/w/one/unpack", false, "A/B"), "https://app.example/w/one/unpack/c/A%2FB");
});

test("place photo uses the typed location file column for native and web uploads", async () => {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const host = {
    async call(method: string, params: Record<string, unknown>) { calls.push({ method, params }); return method === "kernel.file.upload_link" ? { url: "new:photo", headers: [] } : null },
    async sendFile() {}, canWorkOffline: true,
  } as unknown as Host;
  const data = inventoryData(host), location = blankLocation(), photo = { file: new File(["photo"], "place.jpg", { type: "image/jpeg" }), name: "place.jpg", kind: "image/jpeg", size: 5, fileId: "file-1" as ItemPhotoRow["file"] };
  await data.uploadPlacePhoto(location, { ...photo, fileId: photo.fileId! });
  assert.equal(calls[0]?.method, "unpack.location.save");
  assert.equal(calls[1]?.method, "kernel.file.upload_link");
  assert.deepEqual(calls[1]?.params, { table: "unpack__location", key: [location.id], file: "file-1", kind: "image/jpeg", size: 5 });
  assert.equal(calls[2]?.method, "kernel.file.finish");
});

test("codes preserve meaningful zeroes, URL payloads and duplicates", () => {
  assert.equal(normalizeCode("  0012300  "), "0012300");
  assert.equal(normalizeCode(" https://example.test/?a=1 "), "https://example.test/?a=1");
  assert.throws(() => normalizeCode("bad\0code"));
  const rows = [item("b", "Second", { code: "001" }), item("a", "First", { details: { ...blankItem().details, barcodes: ["001"] } }), item("c", "Wrong", { code: "0001" })];
  assert.deepEqual(codeMatches(rows, " 001 ").map((i) => i.id), ["a", "b"]);
});

test("location paths, tree filtering and cycles stay bounded and repairable", () => {
  const locations = [at("root", "Room"), at("shelf", "Shelf", "root"), at("box", "Box", "shelf"), at("orphan", "Orphan", "missing"), at("cycle", "Cycle", "cycle")];
  assert.deepEqual(locationPath("box" as LocationRow["id"], locations).map((l) => l.id), ["root", "shelf", "box"]);
  assert.equal(descendantsOf("root" as LocationRow["id"], locations).size, 3);
  assert.equal(buildLocationTree(locations).length, 3);
  assert.equal(locationPath("cycle" as LocationRow["id"], locations).length, 1);
  const matches = flattenTree(filterTree(locations, "box"));
  assert.ok(matches.some((l) => l.location.id === "box"));
  assert.ok(matches.some((l) => l.location.id === "root"), "matching children retain ancestors");
});

test("rich filters search specs/tags/MPN/barcodes and exact subtree/direct boundaries", () => {
  const locations = [at("root", "Room"), at("box", "Box", "root")];
  const rows = [
    item("1", "Battery", { code: "123", note: "AA", details: { ...blankItem().details, tags: ["power"], specs: { Voltage: "3.7V" } } }),
    item("2", "Spare batteries", { description: "AA cells", location_id: "box" as ItemRow["location_id"], quantity: 2, quantity_milli: 500, details: { ...blankItem().details, mpn: "AA-4" } }),
    item("3", "Charger", { note: "for batteries", quantity: 4 }),
  ];
  assert.deepEqual(filterItems(rows, locations, { text: "batter", location: null, subtree: true, unlocated: false, sort: "name" }).map((i) => i.id), ["1", "2", "3"]);
  assert.equal(searchRank(rows[0]!, "123"), 0);
  assert.equal(filterItems(rows, locations, { text: "3.7", location: null, subtree: true, unlocated: false, sort: "name" }).length, 1);
  assert.deepEqual(filterItems(rows, locations, { text: "", location: "root" as LocationRow["id"], subtree: true, unlocated: false, sort: "quantity" }).map((i) => i.id), ["2"]);
  assert.equal(filterItems(rows, locations, { text: "", location: "root" as LocationRow["id"], subtree: false, unlocated: false, sort: "name" }).length, 0);
  assert.equal(filterItems(rows, locations, { text: "", location: null, subtree: true, unlocated: false, sort: "name", tag: "power" }).length, 1);
});

test("move guards refuse recursive changes, room nesting and unknown destinations", () => {
  const locations = [{ ...at("root", "Room"), kind: "room" }, { ...at("other", "Garage"), kind: "room" }, at("box", "Box", "root")];
  assert.equal(canMoveLocation("root" as LocationRow["id"], "box" as LocationRow["id"], locations), false);
  assert.equal(canMoveLocation("root" as LocationRow["id"], "other" as LocationRow["id"], locations), false);
  assert.equal(canMoveLocation("box" as LocationRow["id"], "missing" as LocationRow["id"], locations), false);
  assert.equal(canMoveLocation("box" as LocationRow["id"], null, locations), true);
});

test("rack sync defaults partition names to partition IDs and preserves custom display names", () => {
  const room = { ...at("room-1", "Workshop"), kind: "room" };
  const rack = { ...at("rack-1", "Parts rack", room.id), kind: "rack" };
  const spec = defaultRackSpec(rack.name);
  const first = planRackSync(rack, spec, [room]);
  const parts = first.save.filter((l) => l.kind === "partition");
  assert.ok(parts.length > 0);
  for (const part of parts) {
    assert.equal(part.name, part.details.rack_node);
  }
  const renamed = first.save.map((l) => (l.id === parts[0]!.id ? { ...l, name: "USB cables" } : l));
  const second = planRackSync(rack, spec, [room, ...renamed]);
  const updatedFirst = second.save.find((l) => l.id === parts[0]!.id);
  assert.equal(updatedFirst?.name, "USB cables");
  assert.equal(updatedFirst?.details.rack_node, parts[0]!.details.rack_node);
});

test("duplicating a rack preserves geometry while generating fresh unique partition IDs and codes", () => {
  const room = { ...at("room-1", "Workshop"), kind: "room" };
  const rack = { ...at("rack-1", "Main parts rack", room.id), kind: "rack" };
  const spec = defaultRackSpec(rack.name);
  const first = planRackSync(rack, spec, [room]);
  const existing = [room, ...first.save];

  const copyName = duplicateRackName(rack.name, existing);
  assert.equal(copyName, "Main parts rack (copy)");
  const nextPrefix = uniqueRackPrefix(spec.idPrefix ?? rack.name, existing);
  assert.notEqual(nextPrefix, spec.idPrefix);

  const dupSpec = duplicateRackSpec(spec, nextPrefix);
  assert.equal(dupSpec.width, spec.width);
  assert.equal(dupSpec.height, spec.height);
  assert.equal(dupSpec.depth, spec.depth);
  assert.equal(dupSpec.columns.length, spec.columns.length);

  const copyRack = { ...at("rack-2", copyName, room.id), kind: "rack" };
  const second = planRackSync(copyRack, dupSpec, existing);
  const origNodes = new Set(first.save.filter((l) => l.kind === "partition").map((l) => l.details.rack_node));
  const copyParts = second.save.filter((l) => l.kind === "partition");
  assert.equal(copyParts.length, origNodes.size);
  for (const part of copyParts) {
    assert.ok(part.details.rack_node);
    assert.equal(part.details.code, null);
    assert.equal(origNodes.has(part.details.rack_node), false);
  }
});

test("stock uses quantity*1000 + quantity_milli exactly, including decimal thresholds", () => {
  const value = item("i", "Wire", { quantity: 12, quantity_milli: 375, details: { ...blankItem().details, min_quantity_milli: 13000 } });
  assert.equal(millstock(value), 12375);
  assert.equal(stockUnits(value), 12.375);
  assert.equal(lowStock(value), true);
  assert.equal(parseDecimalMilli("12.375"), 12375);
  assert.equal(parseDecimalMilli("-0.005", true), -5);
  assert.throws(() => parseDecimalMilli("1.2345"));
  assert.throws(() => parseDecimalMilli("-1"));
  assert.throws(() => parseDecimalMilli("1e3"));
});

test("photo ordering remains deterministic", () => {
  const photo = (id: string, position: number): ItemPhotoRow => ({ id: id as ItemPhotoRow["id"], item_id: "i" as ItemPhotoRow["item_id"], name: id, kind: "image/jpeg", size: 1, file: null, position });
  const photos = [photo("b", 1024), photo("a", 0), photo("c", 2048)];
  assert.equal(nextPhotoPosition(photos), 3072);
  assert.deepEqual(movePhoto(photos, "b", -1).map((p) => p.id), ["b", "a", "c"]);
  assert.deepEqual(movePhoto(photos, "a", -1).map((p) => p.id), ["a", "b", "c"]);
});

test("print stocks preserve exact geometry, first-sheet offset, copies and roll pages", () => {
  const sheet = layoutById("a4-5x13"), labels = Array.from({ length: 65 }, (_, i) => ({ code: `C${i}`, display: `C${i}` }));
  assert.equal(sheet.labelW, 38.1); assert.equal(sheet.marginLeft, 4.75); assert.equal(perPage(sheet), 65);
  const pages = printPages(labels, sheet, { ...DEFAULT_PRINT, offset: 5 });
  assert.equal(pages.length, 2); assert.deepEqual(pages[0]!.slice(0, 5), [null, null, null, null, null]); assert.equal(pages[0]!.length, 65);
  assert.equal(printPages(labels.slice(0, 2), sheet, { ...DEFAULT_PRINT, copies: 2 })[0]!.length, 4);
  assert.equal(printPageCount(65, sheet, { ...DEFAULT_PRINT, offset: 5 }), 2);
  const roll = layoutById("roll-50x25"), rollPages = printPages(labels.slice(0, 2), roll, { ...DEFAULT_PRINT, offset: 50, copies: 2 });
  assert.equal(rollPages.length, 4); assert.equal(rollPages[0]!.length, 1); assert.equal(rollPages[0]![0]!.code, "C0");
});

test("scan reducer is newest-first/bounded and stock/move undo targets the original state", () => {
  const entries: ScanEntry[] = [{ id: 1, raw: "old", at: 1, status: "done" }];
  const added = scanReducer(entries, { type: "add", entry: { id: 2, raw: "new", at: 2, status: "pending" } });
  assert.deepEqual(added.map((e) => e.id), [2, 1]);
  assert.equal(scanReducer(added, { type: "patch", id: 2, patch: { text: "done", status: "done" } })[0]!.text, "done");
  assert.deepEqual(scanReducer(added, { type: "clear" }), []);
  const value = item("i", "Thing", { location_id: "old" as ItemRow["location_id"], quantity: 2 });
  assert.deepEqual(nextScanUndo("putaway", value, "new" as LocationRow["id"]), { kind: "move", items: ["i"], location: "old" });
  assert.deepEqual(nextScanUndo("stockIn", value, null), { kind: "quantity", item: "i", deltaMilli: -1000, reason: "scan undo" });
  assert.deepEqual(nextScanUndo("stockOut", value, null), { kind: "quantity", item: "i", deltaMilli: 1000, reason: "scan out undo" });
  assert.deepEqual(nextScanUndo("stockOut", item("e", "Empty", { quantity: 0 }), null), { error: "Not enough stock to take one." });
});

test("wedge parsing requires fast input, minimum length and Enter", () => {
  assert.deepEqual(wedgeKey("", "A", 100), { buffer: "A" });
  assert.deepEqual(wedgeKey("AB", "C", 10), { buffer: "ABC" });
  assert.deepEqual(wedgeKey("ABC", "Enter", 10), { buffer: "" });
  assert.deepEqual(wedgeKey("ABCD", "Enter", 10), { buffer: "", scan: "ABCD" });
});

test("activity grouping keeps newest entries in local-day groups", () => {
  const now = new Date(2026, 5, 10, 12), row = (id: string, date: Date): ActivityRow => ({ id: id as ActivityRow["id"], target_kind: "item", target: "i", target_name: "Item", action: "updated", detail: "{}", user_id: null, created_at: date.getTime() });
  assert.deepEqual(groupActivity([row("1", now), row("2", new Date(2026, 5, 10, 1)), row("3", new Date(2026, 5, 9, 23))], now).map((g) => [g.label, g.entries.length]), [["Today", 2], ["Yesterday", 1]]);
});

test("typed adapter sends snake_case milli quantity and complete contract payloads", async () => {
  const calls: { method: string; params: Record<string, unknown> }[] = [], current = item("i", "Batteries", { quantity: 4 });
  const host = { async call(method: string, params: Record<string, unknown>) { calls.push({ method, params }); if (method === "unpack.inventory") return { ...inventory, items: [current] }; if (method === "unpack.item.quantity") return current; if (method === "unpack.item.save") return current; if (method === "unpack.item.move") return [current]; return null } } as unknown as Host;
  const data = inventoryData(host);
  await data.changeQuantity(current.id, 6375, "editor");
  const quantity = calls.at(-1)!;
  assert.equal(quantity.method, "unpack.item.quantity"); assert.deepEqual(quantity.params, { item: "i", delta_milli: 6375, reason: "editor" });
  await data.moveItems([current.id], null); assert.deepEqual(calls.at(-1)!.params, { items: ["i"], location: null });
  await data.activity({ target_kind: "item", target: "i", count: 60 }); assert.deepEqual(calls.at(-1)!.params, { target_kind: "item", target: "i", count: 60 });
  await data.importCsv("Name\nA", true); assert.deepEqual(calls.at(-1)!.params, { csv: "Name\nA", dry_run: true });
});


test("QR labels and arbitrary deep links use the standard qrcode matrix", async () => {
  const { qrMatrix, qrPath } = await import("../qr.ts");
  const { default: QRCode } = await import("qrcode");
  for (const text of ["K7QM2X", "https://app.twodb.io/w/test/unpack/c/K7QM2X?long=1&x=2", "é☃", "x".repeat(500)]) {
    const actual = qrMatrix(text), expected = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
    assert.deepEqual(actual, Array.from({ length: expected.size }, (_, y) => Array.from({ length: expected.size }, (_, x) => !!expected.data[y * expected.size + x])));
    assert.ok(qrPath(text).d.startsWith("M"));
  }
  assert.notDeepEqual(qrPath("K7QM2X").d, qrPath("K7QM2Y").d);
});
