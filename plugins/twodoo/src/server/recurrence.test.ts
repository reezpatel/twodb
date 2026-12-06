import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseRule, nextOccurrence, canRecur, smartRanges, toDayKey } from "./recurrence.js";

describe("parseRule", () => {
  it("parses the RRULE subset", () => {
    assert.deepEqual(parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MON,WED;COUNT=5;UNTIL=2026-12-31"), {
      freq: "WEEKLY",
      interval: 2,
      byDay: [1, 3],
      count: 5,
      until: "2026-12-31",
    });
  });
  it("returns null for empty rules", () => {
    assert.equal(parseRule(null), null);
    assert.equal(parseRule(""), null);
  });
});

describe("nextOccurrence", () => {
  it("advances a daily rule by interval days preserving time", () => {
    const from = new Date(2026, 0, 1, 9, 30, 0);
    const next = nextOccurrence("FREQ=DAILY;INTERVAL=2", from)!;
    assert.equal(toDayKey(next), "2026-01-03");
    assert.equal(next.getHours(), 9);
    assert.equal(next.getMinutes(), 30);
  });
  it("advances weekly by BYDAY", () => {
    // Thu 2026-01-01 → next Monday is 2026-01-05
    const from = new Date(2026, 0, 1, 9, 0, 0);
    const next = nextOccurrence("FREQ=WEEKLY;INTERVAL=1;BYDAY=MON", from)!;
    assert.equal(next.getDay(), 1);
    assert.equal(toDayKey(next), "2026-01-05");
  });
  it("advances monthly preserving day of month", () => {
    const from = new Date(2026, 0, 15, 9, 0, 0);
    const next = nextOccurrence("FREQ=MONTHLY;INTERVAL=1", from)!;
    assert.equal(toDayKey(next), "2026-02-15");
  });
  it("respects UNTIL", () => {
    assert.equal(nextOccurrence("FREQ=DAILY;UNTIL=2026-01-02", new Date(2026, 0, 10)), null);
  });
});

describe("canRecur", () => {
  it("stops at COUNT", () => {
    assert.equal(canRecur("FREQ=DAILY;COUNT=3", 3), false);
    assert.equal(canRecur("FREQ=DAILY;COUNT=3", 2), true);
  });
});

describe("smartRanges", () => {
  it("computes today with overdue", () => {
    const now = new Date(2026, 0, 15, 12, 0, 0);
    const r = smartRanges(now, "today")!;
    assert.equal(r.includeOverdue, true);
    assert.equal(toDayKey(r.start), "2026-01-15");
    assert.equal(toDayKey(r.end), "2026-01-15");
  });
});
