import assert from "node:assert/strict";
import test from "node:test";
const { allocationReceivers, allocationSum, equalizeAllocation, normalizeAllocations, shiftAllocation } = await import("./allocation.ts");
const segments = [{ id: "rent", label: "Rent", min: 10 }, { id: "food", label: "Food", min: 5 }, { id: "savings", label: "Savings", min: 5 }, { id: "fun", label: "Fun" }];

test("allocation normalizes to 100%, keeps minima, and honors locked shares", () => {
  assert.deepEqual(normalizeAllocations([40, 25, 20, 15], segments, 1), [40, 25, 20, 15]);
  assert.deepEqual(normalizeAllocations([0, 0, 0, 0], segments, 1), [10, 5, 5, 80]);
  assert.equal(allocationSum(normalizeAllocations([200, 10, 10, 10], segments, 1)), 100);
  assert.deepEqual(normalizeAllocations([0, 0, 0, 0], segments, 1, ["fun"]), [10, 5, 85, 0]);
  assert.equal(normalizeAllocations([], [], 1).length, 0);
});

test("allocation moves the nearest unlocked neighbors without crossing floors", () => {
  assert.deepEqual(shiftAllocation([40, 25, 20, 15], segments, [], 0, 8, 1), [48, 17, 20, 15]);
  assert.deepEqual(shiftAllocation([40, 25, 20, 15], segments, ["food"], 0, 8, 1), [48, 25, 12, 15]);
  assert.deepEqual(shiftAllocation([40, 25, 20, 15], segments, [], 0, -50, 1), [10, 55, 20, 15]);
  assert.equal(allocationReceivers(segments, ["rent", "food", "savings", "fun"], 1), null);
  assert.equal(allocationSum(shiftAllocation([40, 25, 20, 15], segments, [], 0, 8, 0.5)), 100);
});

test("allocation equalizes a pair and leaves locked pairs unchanged", () => {
  assert.deepEqual(equalizeAllocation([40, 20, 20, 20], segments, [], 0, 1), [30, 30, 20, 20]);
  assert.deepEqual(equalizeAllocation([10, 20, 20, 50], segments, [], 0, 1), [15, 15, 20, 50]);
  assert.deepEqual(equalizeAllocation([40, 20, 20, 20], segments, ["rent", "food"], 0, 1), [40, 20, 20, 20]);
});
