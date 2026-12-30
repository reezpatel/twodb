import assert from "node:assert/strict";
import test from "node:test";
const { buildPlannerDay, bestStart, clock, dialSlice, fieldsIn, kindAt, mod, offsetOf, segmentsFor, shiftLabel, statusFor, turn } = await import("./timezone.ts");

const people = [{ timeZone: "Europe/Paris", workStart: 9, workEnd: 18 }, { timeZone: "Asia/Kolkata", workStart: 9, workEnd: 18 }];
const date = new Date("2026-12-15T12:00:00Z");
const day = buildPlannerDay(people, date, date);

test("planner converts zones with fractional offsets and the date's DST offset", () => {
  assert.deepEqual(day.shifts, [0, 270]);
  assert.deepEqual(day.shiftLabels, ["same time", "+4h30"]);
  assert.equal(offsetOf("Europe/Paris", new Date("2026-06-15T12:00:00Z")), 120);
  assert.equal(fieldsIn("Asia/Kolkata", date).minutes, 1050);
  assert.equal(shiftLabel(-570), "−9h30");
});

test("planner finds working hours, nights, and the best available slot", () => {
  assert.equal(statusFor(people[0], 0, 9 * 60, 60), "working");
  assert.equal(statusFor(people[0], 0, 23 * 60, 60), "asleep");
  assert.equal(kindAt(22 * 60, 9, 18), "night");
  assert.equal(segmentsFor(people[0]).at(-1)?.kind, "night");
  const best = bestStart(people, day.shifts, 60);
  assert.equal(statusFor(people[0], 0, best, 60), "working");
  assert.equal(statusFor(people[1], 270, best, 60), "working");
});

test("planner dial wraps midnight and draws a continuous wedge", () => {
  assert.equal(mod(-15, 1440), 1425);
  assert.equal(turn(1430, 10), 20);
  assert.equal(turn(10, 1430), -20);
  assert.equal(clock(1500), "01:00");
  assert.match(dialSlice(53, 140, 0, 60), /^M 170 30 /);
  assert.match(dialSlice(53, 140, 0, 1440), /Z$/);
});
