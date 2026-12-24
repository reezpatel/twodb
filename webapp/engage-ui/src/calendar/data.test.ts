import { atTime, dayUtc } from "@twodb/app-kit/lib";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Occurrence } from "../api/engage.ts";
import { columns, lanes } from "../../../../blocks/src/calendar-layout.ts";
import { daysOf, place } from "./data.ts";

const zone = "Asia/Kolkata";
const on = (starts_at: number, ends_at: number, all_day = false) => ({ event: { all_day }, starts_at, ends_at }) as Occurrence;
const at = (day: string, time: string) => atTime(day, time, zone);

test("where an event is drawn", () => {
  const week = (o: Occurrence) => place(o, zone, "2026-12-21", 7);
  assert.deepEqual(week(on(at("2026-12-22", "09:00"), at("2026-12-22", "10:30"))), { parts: [{ day: 1, start: 540, end: 630 }] });
  // Over midnight it is on both days, and one that ends at midnight only on the first.
  assert.deepEqual(week(on(at("2026-12-22", "22:00"), at("2026-12-23", "06:00"))).parts, [{ day: 1, start: 1320, end: 1440 }, { day: 2, start: 0, end: 360 }]);
  assert.deepEqual(week(on(at("2026-12-22", "22:00"), at("2026-12-23", "00:00"))).parts, [{ day: 1, start: 1320, end: 1440 }]);
  assert.deepEqual(week(on(at("2026-12-20", "23:00"), at("2026-12-21", "01:00"))).parts, [{ day: 0, start: 0, end: 60 }]);
  assert.deepEqual(week(on(at("2026-12-22", "09:00"), at("2026-12-22", "09:00"))).parts, [{ day: 1, start: 540, end: 540 }]);
  // A whole day is the same day everywhere.
  const festival = on(dayUtc("2026-12-24"), dayUtc("2026-12-26"), true);
  assert.deepEqual(week(festival).whole, { from: 3, to: 4 });
  assert.deepEqual(daysOf(festival, "America/Los_Angeles"), ["2026-12-24", "2026-12-25"]);
  assert.deepEqual(week(on(dayUtc("2026-12-01"), dayUtc("2027-01-01"), true)).whole, { from: 0, to: 6 });
  assert.deepEqual(week(on(dayUtc("2026-12-28"), dayUtc("2026-12-29"), true)), { parts: [] });
});

test("events at the same time are side by side", () => {
  const e = (start: number, end: number) => ({ start, end });
  assert.deepEqual(columns([e(0, 60), e(30, 90), e(60, 120), e(200, 260)]), [{ column: 0, of: 2 }, { column: 1, of: 2 }, { column: 0, of: 2 }, { column: 0, of: 1 }]);
  assert.deepEqual(columns([]), []);
  const many = Array.from({ length: 60 }, (_, i) => e((i * 37) % 500, ((i * 37) % 500) + 20 + ((i * 13) % 90)));
  const c = columns(many);
  many.forEach((a, i) => many.forEach((b, j) => i < j && a.start < b.end && b.start < a.end && assert.ok(c[i]!.column !== c[j]!.column && c[i]!.of === c[j]!.of)));
  assert.deepEqual(lanes([{ from: 0, to: 2 }, { from: 1, to: 1 }, { from: 3, to: 4 }]), [0, 1, 0]);
});
