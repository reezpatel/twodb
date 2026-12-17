import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canRecur, nextRecurrence, parseRecurrence, smartRange, toDayKey } from "./recurrence.js";

describe("ticket recurrence and smart ranges", () => {
  it("advances daily, weekly and monthly dates", () => {
    assert.equal(nextRecurrence("FREQ=DAILY", "2026-01-31"), "2026-02-01");
    assert.equal(nextRecurrence("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE", "2026-01-05"), "2026-01-07");
    assert.equal(nextRecurrence("FREQ=MONTHLY", "2026-01-31"), "2026-03-03");
  });
  it("honors recurrence counts", () => {
    assert.equal(canRecur("FREQ=DAILY;COUNT=3", 2), true);
    assert.equal(canRecur("FREQ=DAILY;COUNT=3", 3), false);
    assert.equal(canRecur(null, 0), false);
    assert.equal(parseRecurrence("FREQ=WEEKLY;BYDAY=FR")?.byDay[0], 5);
  });
  it("uses local due-date ranges, with overdue tickets in Today", () => {
    const now = new Date(2026, 0, 14, 12);
    assert.deepEqual(smartRange(now, "today"), { after: null, before: "2026-01-14" });
    assert.deepEqual(smartRange(now, "tomorrow"), { after: "2026-01-15", before: "2026-01-15" });
    assert.deepEqual(smartRange(now, "week"), { after: "2026-01-12", before: "2026-01-18" });
    assert.deepEqual(smartRange(now, "month"), { after: "2026-01-01", before: "2026-01-31" });
    assert.equal(smartRange(now, "all"), null);
    assert.equal(toDayKey(now), "2026-01-14");
  });
});
