import assert from "node:assert/strict";
import test from "node:test";
const {
  sliderClosestThumb, sliderConstrainValue, sliderNormalizeValues, sliderSnap,
  sliderThumbPositions, sliderTicks, sliderTrackSegments, sliderTickActive,
  sliderValueFromPointer, SLIDER_SIZES,
} = await import("./slider-utils.ts");

test("slider snaps relative to its minimum without floating point noise", () => {
  assert.equal(sliderSnap(12.3, 10, 20, 0.5), 12.5);
  assert.equal(sliderSnap(0.29, 0, 1, 0.1), 0.3);
  assert.equal(sliderSnap(-20, 0, 100, 1), 0);
  assert.equal(sliderSnap(20, 0, 10, 0), 10);
});

test("slider pointer coordinates are clamped and snapped", () => {
  assert.equal(sliderValueFromPointer(250, 100, 300, 0, 100, 0), 50);
  assert.equal(sliderValueFromPointer(220, 100, 300, 0, 100, 10), 40);
  assert.equal(sliderValueFromPointer(0, 100, 300, 0, 100, 1), 0);
  assert.equal(sliderValueFromPointer(900, 100, 300, 0, 100, 1), 100);
  assert.equal(sliderValueFromPointer(200, 100, 0, 0, 100, 1), 0);
});

test("slider normalizes and sorts arrays, respecting separation", () => {
  assert.deepEqual(sliderNormalizeValues([80, 20], 0, 100, 1, 10), [20, 80]);
  assert.deepEqual(sliderNormalizeValues([95, 98], 0, 100, 1, 10), [85, 98]);
  assert.deepEqual(sliderNormalizeValues([10, 11], 0, 100, 1, 200), [50, 50]);
  assert.deepEqual(sliderNormalizeValues([1, 2], 0, 100, 1, 10), [1, 10]);
  assert.deepEqual(sliderNormalizeValues([], 0, 100, 1), [0]);
});

test("slider constrains each thumb to its neighbors", () => {
  assert.equal(sliderConstrainValue([20, 80], 0, 90, 0, 100, 1, 10), 70);
  assert.equal(sliderConstrainValue([20, 80], 1, 0, 0, 100, 1, 10), 30);
  assert.equal(sliderConstrainValue([20, 80], 0, 40, 0, 100, 10, 10), 40);
  assert.equal(sliderClosestThumb([20, 80], 55), 1);
  assert.equal(sliderClosestThumb([20, 80], 50), 1);
});

test("slider visually separates coincident thumbs at the ends", () => {
  assert.deepEqual(sliderThumbPositions([50, 50], 0, 100, 500, null), [48.4, 51.6]);
  assert.deepEqual(sliderThumbPositions([0, 0], 0, 100, 500, null), [0, 3.2]);
  assert.deepEqual(sliderThumbPositions([100, 100], 0, 100, 500, null), [96.8, 100]);
  assert.deepEqual(sliderThumbPositions([20, 80], 0, 100, 500, null), [20, 80]);
});

test("slider segments cover single, range, and both centered directions", () => {
  assert.deepEqual(sliderTrackSegments([50], [50], false, null).map((segment) => segment.active), [true, false]);
  assert.deepEqual(sliderTrackSegments([20, 80], [20, 80], false, null).map((segment) => segment.active), [false, true, false]);
  assert.deepEqual(sliderTrackSegments([25], [25], true, null).map((segment) => [segment.start, segment.end, segment.active]), [[0, 25, false], [25, 50, true], [50, 100, false]]);
  assert.deepEqual(sliderTrackSegments([75], [75], true, null).map((segment) => [segment.start, segment.end, segment.active]), [[0, 50, false], [50, 75, true], [75, 100, false]]);
  assert.equal(sliderTrackSegments([50], [50], true, null).some((segment) => segment.active), false);
});

test("slider generates bounded discrete ticks and highlights the right region", () => {
  assert.deepEqual(sliderTicks(10, 15, 1), [10, 11, 12, 13, 14, 15]);
  assert.deepEqual(sliderTicks(0, 1, 0), []);
  assert.deepEqual(sliderTicks(0, 1000, 0.1), []);
  assert.equal(sliderTickActive(50, [60], false, 0, 100), true);
  assert.equal(sliderTickActive(-75, [-75], true, -100, 100), true);
  assert.equal(sliderTickActive(25, [25, 75], false, 0, 100), true);
});


test("slider supports coincident thumbs, fractional bounds, and zero range", () => {
  assert.deepEqual(sliderNormalizeValues([50, 50], 0, 100, 1, 0), [50, 50]);
  assert.deepEqual(sliderNormalizeValues([50], 50, 50, 1), [50]);
  assert.equal(sliderValueFromPointer(20, 0, 100, 10, 10, 1), 10);
  assert.equal(sliderConstrainValue([50, 50], 1, 100, 0, 100, 1, 0), 100);
});

test("slider sizes ascend from small through the regular default track", () => {
  assert.equal(SLIDER_SIZES.sm.track, 6);
  assert.equal(SLIDER_SIZES.default.track, 8);
  assert.equal(SLIDER_SIZES.md.track, 12);
  assert.ok(SLIDER_SIZES.sm.track < SLIDER_SIZES.default.track);
  assert.ok(SLIDER_SIZES.default.track < SLIDER_SIZES.md.track);
  assert.ok(Object.values(SLIDER_SIZES).every((size) => size.thumb >= 44));
});
