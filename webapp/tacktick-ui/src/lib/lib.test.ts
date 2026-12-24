import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { BoardSetup, HabitInfo, TicketInfo } from "../api/tacktick.ts";
import { describe, oldDescription } from "./activity.ts";
import { byDay, dayName, isLate, monthDays, showSchedule, spanOf, streakIn, withCount, yearOf } from "./days.ts";
import { filtersIn, fits, groupsOf, readView, toFilter, writeView } from "./filter.ts";
import { namesOf, withIds, withNames } from "./mentions.ts";
import { between, moved } from "./order.ts";
import { movePlain, readLine } from "./quick.ts";
import { readRepeat, showRepeat, writeRepeat } from "./repeat.ts";
import { timeline } from "./talk.ts";
import { after, behindAfter, doneStatus, firstStatus, parts, placed, values } from "./tickets.ts";
import { readMinutes, showMinutes, suggestPrefix, totals } from "./words.ts";

test("the screens have no looks of their own", () => {
  for (const folder of [join(import.meta.dirname, ".."), join(import.meta.dirname, "../../../tacktick/src"), join(import.meta.dirname, "../../../app-kit/src")])
    for (const f of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")))
      assert.doesNotMatch(readFileSync(join(folder, f), "utf8"), /className|style=|<(div|span|button|input|iframe|svg|p|ul|li|a)\b/, f);
});

/** The same lines as the server is tested with. */
test("quick-add means the same as on the server", () => {
  const all = JSON.parse(readFileSync(join(import.meta.dirname, "../../../../plugins/tacktick/core/tests/quick.json"), "utf8"));
  assert.ok(all.length > 80);
  for (const { text, today = "2026-12-24", plain = [], ...want } of all) {
    const { chips: _, ...is } = readLine(text, today, plain);
    const line = Object.fromEntries(Object.entries(is).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)));
    assert.deepEqual(line, want, JSON.stringify(text));
  }
});
test("quick-add: chips know their words", () => {
  const chips = readLine("Pay rent on fri at 5pm #home every 2 weeks", "2026-12-24").chips.map((c) => [c.kind, c.from, c.to]);
  assert.deepEqual(chips, [["day", 2, 4], ["time", 4, 6], ["label", 6, 7], ["repeat", 7, 10]]);
});
test("quick-add: whatever is typed, no word is lost", () => {
  const words = ["every", "mon,", "and", "in", "3", "next", "week", "month", "year", "fri", "!", "!!!!", "#", "#é", "@", "@@", "/ab", "16", "feb", "29th", "5", "pm", "5pm", "pm", ":", "17:30", "é", "ıst", "at", "on", "daily", ",", ")", "9999", "!é", "#a,", "日", "2026-12-31", "9999-12-31", "sat", "am", "\u0085"];
  let n = 1;
  const next = (m: number) => ((n = (Math.imul(n, 1_103_515_245) + 12_345) & 0x7fffffff), (n >> 8) % m);
  for (const today of ["2026-12-24", "1900-01-01", "9999-12-31", "2028-02-29"])
    for (let i = 0; i < 10_000; i++) {
      const line = Array.from({ length: next(7) }, () => words[next(words.length)]!);
      const plain = next(3) ? [] : [next(7)];
      const l = readLine(line.join(" "), today, plain);
      const inChips = l.chips.reduce((n, c) => n + c.to - c.from, 0);
      const real = line.filter((w) => w !== "\u0085").length;
      assert.equal(l.title.split(" ").filter(Boolean).length + inChips, real, `${JSON.stringify(line)} ${JSON.stringify(l)}`);
      assert.ok(l.chips.every((c, i) => c.from >= (l.chips[i - 1]?.to ?? 0) && !plain.some((p) => p >= c.from && p < c.to)), JSON.stringify([line, l]));
      if (l.day) assert.match(l.day, /^\d{4}-\d\d-\d\d$/);
    }
});

test("repeating, from and to a rule", () => {
  for (const rule of ["FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "FREQ=MONTHLY;BYMONTHDAY=31;COUNT=5", "FREQ=YEARLY;UNTIL=20261231", "FREQ=WEEKLY;BYDAY=SU"]) assert.equal(writeRepeat(readRepeat(rule)!), rule);
  assert.equal(writeRepeat({ every: "DAILY", interval: 1, days: [0], monthDay: 3, ends: { kind: "never" } }), "FREQ=DAILY", "what only fits other units is left out");
  assert.equal(readRepeat("nonsense"), undefined);
  assert.equal(showRepeat("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"), "Every 2 weeks on Mon, Wed");
  assert.equal(showRepeat("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), "Every weekday");
  assert.equal(showRepeat("FREQ=MONTHLY;BYMONTHDAY=31;COUNT=1"), "Every month on day 31, for the last time");
  assert.equal(showRepeat("FREQ=DAILY;UNTIL=20261231", (d) => `<${d}>`), "Every day, until <2026-12-31>");
});

test("places between others", () => {
  assert.equal(between(undefined, undefined), "");
  assert.deepEqual([between("a0", undefined), between(undefined, "a0"), between("a0", "a1"), between("a0", "a0V"), between("az", undefined), between("a0", "a2")], ["a1", "Zz", "a0V", "a0F", "b00", "a1"]);
  let n = 7;
  const all = ["a0"];
  for (let i = 0; i < 3000; i++) {
    n = (Math.imul(n, 1_103_515_245) + 12_345) & 0x7fffffff;
    const at = (n >> 8) % (all.length + 1);
    const p = between(all[at - 1], all[at]);
    assert.ok((all[at - 1] ?? "") < p && p < (all[at] ?? "~") && !/.0$/.test(p.slice(p[0]! >= "a" ? p.charCodeAt(0) - 95 : 92 - p.charCodeAt(0)).padStart(2, "x")), `${all[at - 1]} < ${p} < ${all[at]}`);
    all.splice(at, 0, p);
  }
  const list = ["a0", "a1", "a2"].map((place) => ({ place }));
  assert.equal(moved(list, 0, -1), undefined);
  assert.equal(moved(list, 2, 1), undefined);
  assert.ok(moved(list, 0, 1)! > "a1" && moved(list, 0, 1)! < "a2");
  assert.ok(moved(list, 1, -1)! < "a0");
  assert.ok(moved(list, 1, 1)! > "a2");
});

const [A, B] = ["01MAJ6C0R1KRBVVA1EQY6RVA61", "01MAJ6C0R1KRBVVA1EQY6RVA62"];
test("mentions are ids in the text and names on the screen", () => {
  const people = [{ user: A, name: "Asha Rao" }, { user: B, name: "Asha" }];
  assert.equal(withIds("@Asha Rao, ask @asha. me@Asha @Ashanti é@Asha", people), `@${A}, ask @${B}. me@Asha @Ashanti é@Asha`);
  assert.equal(withNames(`(@${A}) @${B} @${B}x me@${A} @01MAJ6C0R1KRBVVA1EQY6RVA63`, people), `(@Asha Rao) @Asha @${B}x me@${A} @01MAJ6C0R1KRBVVA1EQY6RVA63`);
  const same = [{ user: A, name: "Bo" }, { user: B, name: "Bo" }];
  assert.deepEqual([...namesOf(same).values()], ["Bo", "Bo (2)"]);
  assert.equal(withIds(withNames(`@${B} and @${A}`, same), same), `@${B} and @${A}`, "both ways give the same");
});

const setup = {
  board: { id: "b", mode: "task" },
  statuses: [{ id: "s0", name: "Later", kind: "backlog" }, { id: "s1", name: "Todo", kind: "todo" }, { id: "s2", name: "No", kind: "cancelled" }, { id: "s3", name: "Done", kind: "done" }],
  labels: [{ id: "l1" }, { id: "l2" }], types: [{ id: "t1" }], fields: [], options: [],
} as unknown as BoardSetup;
const ticket = (row: Partial<TicketInfo["ticket"]> = {}, more: Partial<TicketInfo> = {}): TicketInfo =>
  ({ name: "TT-1", kind: "todo", status: "Todo", labels: [], fields: [], ...more, ticket: { id: "x", title: "Paint", description: "", status_id: "s1", archived: false, priority: null, size: null, type_id: null, assignee_id: null, due_on: null, due_time: null, starts_on: null, ...row } }) as TicketInfo;

test("the address keeps filters, but not what is as usual", () => {
  const q = new URLSearchParams("ticket=TT-1");
  const next = writeView(q, { priority: ["high", "none"], text: "a b", sort: "due", closed: true }, setup);
  assert.equal(next.toString(), "ticket=TT-1&priority=high%2Cnone&text=a+b&sort=due&closed=yes");
  const v = readView(next, setup);
  assert.deepEqual([v.priority, v.text, v.sort, v.closed, v.group], [["high", "none"], "a b", "due", true, "status"]);
  assert.equal(filtersIn(v), 2);
  assert.equal(writeView(next, { priority: [], text: "", sort: "place", closed: false, group: "status" }, setup).toString(), "ticket=TT-1");
  // Labels that are gone, and nonsense.
  const odd = readView(new URLSearchParams("label=gone,l1&sort=x&group=toString&due=never&priority=x"), setup);
  assert.deepEqual([odd.label, odd.sort, odd.group, odd.due, odd.priority], [["l1"], "place", "status", "", []]);
});
test("filters for the server, and the same here", () => {
  const f = (q: string, all = false) => toFilter(readView(new URLSearchParams(q), setup), "2026-12-24", 1, all);
  assert.deepEqual(f("").kinds, ["backlog", "todo", "doing"]);
  assert.deepEqual([f("closed=yes").kinds, f("", true).kinds, f("status=s3").kinds, f("archived=yes").kinds], [[], [], [], []]);
  assert.deepEqual([f("due=overdue").due_last, f("due=overdue").due_first, f("due=overdue", true).kinds], ["2026-12-23", null, ["backlog", "todo", "doing"]]);
  assert.deepEqual([f("due=week").due_first, f("due=week").due_last], ["2026-12-21", "2026-12-27"]);
  const yes = (q: string, t: TicketInfo) => assert.ok(fits(t, f(q)), q);
  const no = (q: string, t: TicketInfo) => assert.ok(!fits(t, f(q)), q);
  yes("", ticket());
  no("", ticket({}, { kind: "done" }));
  yes("text=pain tt-1", ticket());
  no("text=paint fence", ticket());
  yes("priority=none", ticket());
  no("priority=high", ticket());
  yes("label=l1,l2", ticket({}, { labels: ["l2"] }));
  no("label=l1", ticket({}, { labels: ["l2"] }));
  yes("due=today", ticket({ due_on: "2026-12-24" }));
  no("due=today", ticket({ due_on: "2026-12-25" }));
  no("due=today", ticket());
  no("due=overdue", ticket());
  no("", ticket({ archived: true }));
});
test("groups", () => {
  const f = toFilter(readView(new URLSearchParams(), setup), "2026-12-24", 1);
  assert.deepEqual(groupsOf("status", f, setup, []).map((g) => g.id), ["s0", "s1"]);
  assert.deepEqual(groupsOf("status", { ...f, kinds: [], status: ["s3"] }, setup, []).map((g) => g.id), ["s3"]);
  assert.deepEqual(groupsOf("priority", f, setup, []).map((g) => g.id), ["urgent", "high", "medium", "low", "none"]);
  assert.deepEqual(groupsOf("assignee", f, setup, ["u"])[1]!.filter.assignee, ["none"]);
  assert.deepEqual(groupsOf("none", f, setup, []), [{ id: "all", filter: f }]);
});

test("a ticket after a change", () => {
  const t = ticket({ priority: "low", due_on: "2026-12-24", due_time: "17:00" }, { labels: ["l1"], fields: [{ ticket_id: "x", field_id: "f", value: { Number: { number: 1 } } }] });
  const a = after(t, values({ status: "s3", priority: "high", clear: ["due_on"], add_labels: ["l2", "l1"], fields: [{ field: "f", value: { Number: { number: 2 } } }] }), setup, { title: "New" });
  assert.deepEqual([a.kind, a.status, a.ticket.status_id, a.ticket.priority, a.ticket.due_on, a.ticket.due_time, a.labels, a.ticket.title], ["done", "Done", "s3", "high", null, null, ["l1", "l2"], "New"]);
  assert.deepEqual(a.fields, [{ ticket_id: "x", field_id: "f", value: { Number: { number: 2 } } }]);
  const b = after(t, values({ remove_labels: ["l1"], clear: ["fields.f", "priority"], points: 0 }), setup);
  assert.deepEqual([b.labels, b.fields, b.ticket.priority, b.ticket.points], [[], [], null, 0]);
  assert.equal(t.ticket.priority, "low", "the old one stays as it was");
  assert.equal(firstStatus(setup.statuses)!.id, "s1");
  assert.equal(doneStatus(setup.statuses)!.id, "s3", "not the cancelled one before it");
});
test("moving in a list", () => {
  const list = ["a", "b", "c"].map((id) => ticket({ id }));
  const ids = (l: TicketInfo[]) => l.map((t) => t.ticket.id).join("");
  assert.equal(ids(placed(list, list[0]!, "b")), "bac");
  assert.equal(ids(placed(list, list[2]!, null)), "cab");
  assert.equal(ids(placed(list, ticket({ id: "n" }), "c")), "abcn");
  assert.deepEqual([behindAfter(["a", "b", "c"], "a", 1), behindAfter(["a", "b", "c"], "b", -1), behindAfter(["a", "b", "c"], "c", -1), behindAfter(["a", "b", "c"], "c", 1), behindAfter(["a"], "a", -1)], ["b", null, "a", undefined, undefined]);
  assert.deepEqual(parts([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(parts([]), []);
});

test("numbers as words", () => {
  assert.deepEqual([showMinutes(150), showMinutes(60), showMinutes(5), showMinutes(0)], ["2 h 30 min", "1 h", "5 min", "0 min"]);
  for (const [text, n] of [["2h 30m", 150], ["1.5 h", 90], ["1,5h", 90], ["90", 90], ["45 min", 45], ["1:30", 90], ["2 hours", 120], ["", undefined], ["soon", undefined], ["-5", undefined], ["1:75", undefined]] as const) assert.equal(readMinutes(text), n, text);
  const t = (points: number | null, minutes: number | null, size: string | null) => ({ points, minutes, size });
  const all = [t(1.1, 60, "s"), t(2.2, 30, "s"), t(null, null, "xl"), t(null, null, null)];
  assert.equal(totals(all, { points: false, times: false, sizes: true }), "2 S · 1 XL");
  assert.equal(totals(all, { points: true, times: true, sizes: false }), "3.3 points · 1 h 30 min");
  assert.equal(totals([], { points: true, times: true, sizes: true }), "");
  assert.deepEqual([suggestPrefix("Garden", []), suggestPrefix("My new house plan", []), suggestPrefix("Garden", ["GARD"]), suggestPrefix("Été", []), suggestPrefix("x", []), suggestPrefix("日本", [])], ["GARD", "MNHP", "GARD2", "ETE", "", ""]);
});

test("days", () => {
  const show = (d: string) => `<${d}>`;
  assert.deepEqual(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-30", "2026-12-31", "2026-12-22"].map((d) => dayName(d, "2026-12-24", show)), ["Yesterday", "Today", "Tomorrow", "Wednesday", "<2026-12-31>", "<2026-12-22>"]);
  assert.ok(isLate(ticket({ due_on: "2026-12-23" }), "2026-12-24") && !isLate(ticket({ due_on: "2026-12-24" }), "2026-12-24") && !isLate(ticket({ due_on: "2026-12-23" }, { kind: "done" }), "2026-12-24"));
  const all = ["2026-12-01", "2026-12-23", "2026-12-24", "2026-12-24", null].map((due_on) => ticket({ due_on }));
  assert.deepEqual(byDay(all, "2026-12-24", show).map((p) => [p.title, p.items.length]), [["Overdue", 2], ["<2026-12-24>", 2], ["Without a day", 1]]);
  const month = monthDays("2026-12-24", 1);
  assert.deepEqual([month[0], month.at(-1), month.length], ["2026-11-30", "2027-01-03", 35]);
  assert.deepEqual([monthDays("2026-02-10", 1).length, monthDays("2027-02-10", 1).length, monthDays("2026-08-01", 1).length], [35, 28, 42]);
  assert.deepEqual(spanOf(ticket({ starts_on: "2026-12-20", due_on: "2026-12-24" })), ["2026-12-20", "2026-12-24"]);
  assert.deepEqual(spanOf(ticket({ due_on: "2026-12-24" })), ["2026-12-24", "2026-12-24"]);
  assert.equal(spanOf(ticket()), null);
});
test("habits", () => {
  assert.deepEqual([showSchedule("Daily"), showSchedule({ Weekdays: { days: [5, 1] } }), showSchedule({ TimesAWeek: { times: 3 } }), showSchedule({ Every: { days: 2 } }), showSchedule({ Monthly: { day: 1 } })], ["Every day", "On Mon, Fri", "3 times a week", "Every 2 days", "On day 1 of each month"]);
  assert.deepEqual([streakIn("Daily", 1), streakIn({ TimesAWeek: { times: 3 } }, 2), streakIn({ Monthly: { day: 1 } }, 0)], ["1 day", "2 weeks", "0 months"]);
  const h = { habit: { target: 2, starts_on: "2026-12-21" }, days: [{ day: "2026-12-22", count: 2 }, { day: "2026-12-23", count: 1 }, { day: "2026-12-24", count: 3 }] } as HabitInfo;
  const y = yearOf(h, "2026-12-24", 1, (d) => d);
  assert.equal(y.weeks.length, 53);
  assert.deepEqual(y.weeks.at(-1)!.map((d) => d && d.part), [0, 1, 0.5, 1, null, null, null]);
  assert.ok(y.weeks[0]!.every((d) => d === null), "nothing before it began");
  assert.equal(y.done, 2);
  assert.ok(y.months.length >= 11 && y.months.every((m, i) => !i || m.week - y.months[i - 1]!.week >= 3), JSON.stringify(y.months));
});

test("what happened, as sentences", () => {
  const n = { person: (id: string) => ({ u: "Bo" })[id] ?? "somebody", day: (d: string) => `<${d}>` };
  const say = (field: string, old: string | null, now: string | null) => describe({ action: "changed", changes: [{ field, old, new: now }] }, n);
  assert.equal(say("status", "Todo", "Done"), "changed the status from Todo to Done");
  assert.equal(say("assignee", null, "u"), "set the assignee to Bo");
  assert.equal(say("due_on", "2026-12-24", null), "removed the due day <2026-12-24>");
  assert.equal(say("minutes", null, "90"), "set the time to 1 h 30 min");
  assert.equal(say("label", null, "home"), "added the label “home”");
  assert.equal(say("label", "home", null), "removed the label “home”");
  assert.equal(say("item", "Milk", "Oat milk"), "renamed “Milk” to “Oat milk”");
  assert.equal(say("item_done", null, "Milk"), "ticked “Milk”");
  assert.equal(say("fields.Cost", null, "5"), "set the Cost to 5");
  assert.equal(say("description", "a", "b"), "changed the description");
  assert.equal(say("archived", null, "yes"), "archived it");
  assert.equal(describe({ action: "created", changes: [] }, n), "created this ticket");
  assert.equal(describe({ action: "changed", changes: [{ field: "priority", old: null, new: "high" }, { field: "size", old: "s", new: "xl" }, { field: "title", old: "a", new: "b" }] }, n), "set the priority to High, changed the size from S to XL and changed the title from a to b");
  assert.equal(oldDescription({ changes: [{ field: "description", old: "lost", new: "b" }] }), "lost");
  assert.equal(oldDescription({ changes: [{ field: "title", old: "x", new: "b" }] }), undefined);
});

test("words that stay text, while the line goes on", () => {
  assert.deepEqual(movePlain("Watch Tomorrow", "Watch Tomorrow never", [1]), [1]);
  assert.deepEqual(movePlain("Watch Tomorrow", "Please Watch Tomorrow", [1]), [2]);
  assert.deepEqual(movePlain("Watch Tomorrow", "Watch Tomorro", [1]), []);
  assert.deepEqual(movePlain("a b c d", "a c d", [0, 1, 3]), [0, 2]);
});

test("a check-in counts at once, and never below zero", () => {
  const h = { habit: { target: 2 }, total: 3, days: [{ day: "2026-12-23", count: 3 }] } as unknown as HabitInfo;
  const add = withCount(h, "2026-12-24", 1);
  assert.deepEqual([add.total, add.days], [4, [{ day: "2026-12-23", count: 3 }, { day: "2026-12-24", count: 1 }]]);
  assert.deepEqual(withCount(add, "2026-12-24", -1), h);
  assert.deepEqual(withCount(h, "2026-12-24", -1), h);
});

test("comments and what happened as one list, without a gap", () => {
  const comment = (at: number) => ({ id: `c${at}`, created_at: at }) as never;
  const activity = (at: number, action = "changed") => ({ id: `a${at}`, at, action }) as never;
  const show = (r: ReturnType<typeof timeline>) => [r.entries.map((e) => ("comment" in e ? e.comment.id : e.activity.id)), r.cut];
  assert.deepEqual(show(timeline([comment(5), comment(2)], [activity(4), activity(3, "commented"), activity(1)], 50)), [["c5", "a4", "c2", "a1"], false]);
  // There are more changes than were sent, so older comments wait until they are there, too.
  assert.deepEqual(show(timeline([comment(9), comment(2)], [activity(8), activity(6)], 2)), [["c9", "a8", "a6"], true]);
  assert.deepEqual(show(timeline([comment(9), comment(7)], [activity(8)], 2)), [["c9", "a8", "c7"], true]);
  assert.deepEqual(show(timeline([], [], 50)), [[], false]);
});
