import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createIsoProjector,
  createRackSpec,
  extractRackPartitions,
  formatRackId,
  normalizeRackSpec,
  setRackColumnCount,
  setRackDimensions,
  setRackPartitionCount,
  setRackPartitionDrawer,
  setRackRowCount,
  setRackRowDrawer,
} from "./rack.ts";

test("generates <type><prefix><own-id> IDs for columns, rows, partitions, and drawers", () => {
  let spec = createRackSpec({ idPrefix: "LFRG", columns: 2, rowsPerColumn: 2 });
  assert.equal(spec.idPrefix, "LFRG");
  assert.equal(spec.columns[0]!.id, "CLFRG01");
  assert.equal(spec.columns[1]!.id, "CLFRG02");
  assert.equal(spec.columns[0]!.rows[0]!.id, "RLFRG01");
  assert.equal(spec.columns[0]!.rows[0]!.partitions[0]!.id, "PLFRG01");

  // Marking a row or partition as drawer switches only the leading type code P -> D, keeping <prefix><own-id>.
  spec = setRackRowDrawer(spec, "CLFRG01", "RLFRG02", true);
  assert.equal(spec.columns[0]!.rows[1]!.partitions[0]!.id, "DLFRG02");

  // Toggling back returns PLFRG02.
  spec = setRackRowDrawer(spec, "CLFRG01", "RLFRG02", false);
  assert.equal(spec.columns[0]!.rows[1]!.partitions[0]!.id, "PLFRG02");

  // Adding a new partition uses the next counter with the same prefix.
  spec = setRackPartitionCount(spec, "CLFRG01", "RLFRG01", 2);
  assert.equal(spec.columns[0]!.rows[0]!.partitions[1]!.id, "PLFRG05");

  // Marking that partition as drawer yields DLFRG05.
  spec = setRackPartitionDrawer(spec, "CLFRG01", "RLFRG01", "PLFRG05", true);
  assert.equal(spec.columns[0]!.rows[0]!.partitions[1]!.id, "DLFRG05");
  assert.equal(formatRackId("D", "LFRG", 12), "DLFRG12");
});

test("resizing rack dimensions preserves every column, row, and partition ID", () => {
  const initial = createRackSpec({ idPrefix: "LFRG", width: 120, height: 180, columns: 3, rowsPerColumn: 3 });
  const before = extractRackPartitions(initial).map((p) => p.id);

  const resized = setRackDimensions(initial, { width: 220, height: 140, depth: 50 });
  const after = extractRackPartitions(resized).map((p) => p.id);

  assert.deepEqual(after, before);
  assert.equal(resized.width, 220);
  assert.equal(resized.height, 140);
  assert.equal(resized.depth, 50);
});

test("editing one column or row never changes IDs of untouched partitions across save and reload", () => {
  let spec = createRackSpec({ idPrefix: "LFRG", width: 150, height: 200, columns: 2, rowsPerColumn: 3 });
  const col1 = spec.columns[0]!;
  const col2 = spec.columns[1]!;

  spec = setRackPartitionCount(spec, col1.id, col1.rows[1]!.id, 3);
  const initialRow2Ids = spec.columns[0]!.rows[1]!.partitions.map((p) => p.id);
  spec = setRackPartitionDrawer(spec, col1.id, col1.rows[1]!.id, initialRow2Ids[1]!, true);
  const expectedCol1Row2Ids = spec.columns[0]!.rows[1]!.partitions.map((p) => p.id);
  assert.equal(expectedCol1Row2Ids[1]!.startsWith("DLFRG"), true);

  // Save to JSON and reload later.
  const reloaded = normalizeRackSpec(JSON.parse(JSON.stringify(spec)));

  // Edit unrelated parts: add a 3rd column, change row count in col2, mark col2 row1 as drawer, resize width.
  let edited = setRackColumnCount(reloaded, 3);
  edited = setRackRowCount(edited, col2.id, 5);
  edited = setRackRowDrawer(edited, col2.id, edited.columns[1]!.rows[0]!.id, true);
  edited = setRackDimensions(edited, { width: 210, height: 180 });

  // Untouched col1 row2 retains its exact IDs and drawer state.
  const finalCol1Row2 = edited.columns[0]!.rows[1]!.partitions;
  assert.deepEqual(finalCol1Row2.map((p) => p.id), expectedCol1Row2Ids);
  assert.equal(finalCol1Row2[1]!.drawer, true);

  // Newly added column and rows inherit the saved LFRG prefix.
  assert.equal(edited.columns[2]!.id, "CLFRG03");
  assert.equal(edited.columns[2]!.rows[0]!.id.startsWith("RLFRG"), true);
  assert.equal(edited.columns[2]!.rows[0]!.partitions[0]!.id.startsWith("PLFRG"), true);

  // All partition IDs across the entire rack remain globally unique.
  const allIds = extractRackPartitions(edited).map((p) => p.id);
  assert.equal(new Set(allIds).size, allIds.length);
});

test("removing and re-adding columns without stash never reuses deleted IDs", () => {
  const initial = createRackSpec({ idPrefix: "LFRG", columns: 3, rowsPerColumn: 2 });
  const deletedIds = new Set(initial.columns[2]!.rows.flatMap((r) => r.partitions.map((p) => p.id)));

  const shrunk = setRackColumnCount(initial, 2);
  const regrown = setRackColumnCount(shrunk, 3);
  const newIds = regrown.columns[2]!.rows.flatMap((r) => r.partitions.map((p) => p.id));

  for (const id of newIds) {
    assert.equal(deletedIds.has(id), false, `expected fresh ID, got recycled ${id}`);
  }
});

test("slider session stash restores exact IDs if columns are dragged down and back up", () => {
  const stash = new Map();
  const initial = createRackSpec({ idPrefix: "LFRG", columns: 3, rowsPerColumn: 2 });
  const col3Ids = initial.columns[2]!.rows.flatMap((r) => r.partitions.map((p) => p.id));

  const shrunk = setRackColumnCount(initial, 2, stash);
  const restored = setRackColumnCount(shrunk, 3, stash);
  assert.deepEqual(restored.columns[2]!.rows.flatMap((r) => r.partitions.map((p) => p.id)), col3Ids);
});

test("normalizeRackSpec repairs missing nextId counters with prefix without mutating existing IDs", () => {
  const raw = {
    version: 1 as const,
    idPrefix: "LFRG",
    width: 100,
    height: 160,
    depth: 40,
    columns: [
      {
        id: "CLFRG07",
        rows: [{ id: "RLFRG12", partitions: [{ id: "DLFRG42", drawer: true }] }],
      },
    ],
  };

  const normalized = normalizeRackSpec(raw);
  assert.equal(normalized.columns[0]!.rows[0]!.partitions[0]!.id, "DLFRG42");
  assert.ok(normalized.nextId.partition > 42);

  const withExtra = setRackPartitionCount(normalized, "CLFRG07", "RLFRG12", 2);
  assert.equal(withExtra.columns[0]!.rows[0]!.partitions[0]!.id, "DLFRG42");
  assert.equal(withExtra.columns[0]!.rows[0]!.partitions[1]!.id, "PLFRG43");
});

test("isometric projector fits all 8 rack corners inside the viewBox with finite coordinates", () => {
  for (const [width, height] of [[60, 260], [280, 60], [140, 180]] as const) {
    const projector = createIsoProjector({ width, height, depth: 40 }, 420, 360);
    for (const x of [0, width]) {
      for (const y of [0, height]) {
        for (const z of [0, 40]) {
          const p = projector.project(x, y, z);
          assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
          assert.ok(p.x >= 0 && p.x <= 420, `x out of bounds: ${p.x}`);
          assert.ok(p.y >= 0 && p.y <= 360, `y out of bounds: ${p.y}`);
        }
      }
    }
  }
});
