import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PERIOD, periodBounds, periodLabel, readPeriod, shortMonth, writePeriod } from "./period.ts";
import { dayToday, monthToday } from "./format.ts";

test("the current month is the default, and a saved range is restored", () => {
  const saved = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  assert.equal(readPeriod(), DEFAULT_PERIOD);
  writePeriod("6m");
  assert.equal(readPeriod(), "6m");
  assert.equal(readPeriod("?period=last"), "last");
  assert.equal(readPeriod("?period=unknown"), "6m");
  saved.set("fincal.period", "invalid");
  assert.equal(readPeriod(), "current");
});
test("month presets are inclusive calendar ranges, ending in the current month", () => {
  const now = monthToday();
  assert.equal(periodBounds("current").month, now);
  assert.equal(periodBounds("current").firstDay, `${now}-01`);
  assert.equal(periodBounds("current").lastDay, dayToday());
  const previous = periodBounds("last");
  assert.equal(previous.firstDay, `${previous.month}-01`);
  assert.ok(previous.lastDay!.startsWith(previous.month));
  assert.ok(Number(previous.lastDay!.slice(8, 10)) >= 28);
  assert.notEqual(previous.month, now);
  for (const [period, months] of [["3m", 3], ["6m", 6], ["1y", 12], ["5y", 60]] as const) {
    const bounds = periodBounds(period);
    assert.ok(bounds.lastDay!.startsWith(bounds.month), "ranges cannot extend into the future");
    assert.ok(Number(bounds.lastDay!.slice(8, 10)) >= 28);
    const first = new Date(`${bounds.firstMonth}-01T00:00:00Z`);
    const last = new Date(`${bounds.lastMonth}-01T00:00:00Z`);
    assert.equal((last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() + 1, months);
    assert.equal(bounds.month, now);
    assert.equal(bounds.lastDay, periodBounds(period).lastDay);
  }
});
test("the header uses compact month labels for current and last month", () => {
  assert.equal(shortMonth("2026-12"), "Dec 26");
  assert.equal(shortMonth("2026-11"), "Nov 26");
  assert.equal(shortMonth(periodBounds("current").month), shortMonth(monthToday()));
});
test("lifetime begins with the earliest account and has a useful label", () => {
  assert.deepEqual(periodBounds("lifetime", "2020-04-12"), { period: "lifetime", month: monthToday(), firstMonth: "2020-04", lastMonth: monthToday(), firstDay: "2020-04-12", lastDay: dayToday() });
  assert.equal(periodBounds("lifetime").firstDay, null);
  assert.equal(periodLabel("current"), "Current month");
});
