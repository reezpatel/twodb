import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join as path } from "node:path";
import { test } from "node:test";
import type { LabelRow, MessageRow, ThreadInfo } from "../api/engage.ts";
import { newId } from "./ids.ts";
import { answerTo, doubt, readMailto, readPeople, suggested } from "./people.ts";
import { readRepeat, writeRepeat } from "./repeat.ts";
import { ToldMap } from "./told-map.ts";
import { apply, fits, inverse, mergeFirst, requests, tree, type Patch } from "./threads.ts";
import { addDays, addMonths, atTime, dayAt, isDay, startOfWeek, timeField } from "./time.ts";

test("the screens have no looks of their own", () => {
  const own = [path(import.meta.dirname, ".."), path(import.meta.dirname, "../../../engage/src")];
  for (const folder of own)
    for (const f of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")))
      assert.doesNotMatch(readFileSync(path(folder, f), "utf8"), /className|style=|<(div|span|button|input|iframe|svg)\b/, f);
});

test("ids look like those of the server and are in order", () => {
  const [a, b] = [newId(1000), newId(2000)];
  assert.match(a, /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  assert.ok(a < b);
  assert.notEqual(newId(1000), a);
});

test("times in other time zones, also when the clocks change", () => {
  assert.equal(new Date(atTime("2026-07-01", "09:30", "Asia/Kolkata")).toISOString(), "2026-07-01T04:00:00.000Z");
  for (const zone of ["Asia/Kolkata", "Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Pacific/Apia", "UTC"])
    for (const day of ["2026-03-29", "2026-10-25", "2026-03-08", "2026-11-01", "2026-04-05", "2026-10-04", "2026-01-01", "2026-12-31"])
      for (const time of ["00:00", "01:30", "12:00", "23:59"]) {
        const at = atTime(day, time, zone);
        if (dayAt(at, zone) === day && timeField(at, zone) === time) continue;
        // Only a time that does not exist may move, and by at most an hour.
        assert.ok(Math.abs(Date.parse(`2000-01-01T${timeField(at, zone)}Z`) - Date.parse(`2000-01-01T${time}Z`)) <= 3_600_000, `${zone} ${day} ${time}`);
      }
  // Berlin has no 02:30 that night.
  assert.equal(timeField(atTime("2026-03-29", "02:30", "Europe/Berlin"), "Europe/Berlin"), "03:30");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-01-15", -1), "2025-12-15");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(startOfWeek("2026-12-24", 1), "2026-12-21");
  assert.equal(startOfWeek("2026-12-20", 1), "2026-12-14");
  assert.equal(startOfWeek("2026-12-20", 0), "2026-12-20");
  assert.ok(isDay("2028-02-29") && !isDay("2026-02-29") && !isDay("x"));
});

test("repeating, from and to a rule", () => {
  const zone = "Asia/Kolkata";
  for (const rule of ["FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR", "FREQ=MONTHLY;COUNT=5", "FREQ=YEARLY", "FREQ=WEEKLY;BYDAY=SU"])
    assert.equal(writeRepeat(readRepeat(rule, zone)!, "2026-12-24", false, zone), rule);
  assert.equal(writeRepeat({ every: "WEEKLY", interval: 1, days: [], ends: { kind: "never" } }, "2026-12-24", false, zone), "FREQ=WEEKLY;BYDAY=TH");
  const until = writeRepeat({ every: "DAILY", interval: 1, days: [], ends: { kind: "until", day: "2026-12-31" } }, "2026-12-24", false, zone);
  assert.equal(until, "FREQ=DAILY;UNTIL=20261231T182900Z");
  assert.deepEqual(readRepeat(until, zone)!.ends, { kind: "until", day: "2026-12-31" });
  assert.equal(writeRepeat(readRepeat("FREQ=DAILY;UNTIL=20261231", zone)!, "2026-12-24", true, zone), "FREQ=DAILY;UNTIL=20261231");
  // Kept as they are, rather than read wrongly.
  for (const odd of ["FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYMONTHDAY=1,15", "FREQ=HOURLY", "INTERVAL=2", "FREQ=DAILY;BYDAY=MO", ""]) assert.equal(readRepeat(odd, zone), null, odd);
});

const person = (address: string, name = "") => ({ address, name });
const mail = (m: Partial<MessageRow>) => ({ direction: "in", sender: person("a@x.com"), recipients: [person("me@x.com")], cc: [], reply_to: [], verified: "pass", ...m }) as MessageRow;

test("people", () => {
  assert.deepEqual(readPeople('"Rao, Asha" <asha@x.com>, bruno@x.com;\nC <c@x.com>'), [person("asha@x.com", "Rao, Asha"), person("bruno@x.com"), person("c@x.com", "C")]);
  const m = mail({ recipients: [person("ME@x.com"), person("b@x.com")], cc: [person("a@x.com"), person("b@x.com"), person("c@x.com")] });
  assert.deepEqual(answerTo(m, true, ["me@x.com"]), { recipients: [person("a@x.com")], cc: [person("b@x.com"), person("c@x.com")] });
  assert.deepEqual(answerTo(m, false, ["me@x.com"]).cc, []);
  assert.deepEqual(answerTo(mail({ reply_to: [person("list@x.com")] }), false, []).recipients, [person("list@x.com")]);
  assert.deepEqual(answerTo(mail({ direction: "out", recipients: [person("b@x.com")] }), false, ["a@x.com"]).recipients, [person("b@x.com")]);
  assert.ok(doubt(mail({ verified: "fail" })));
  assert.ok(doubt(mail({ sender: person("bad@evil.com", "service@bank.com") })));
  assert.equal(doubt(mail({ sender: person("a@x.com", "A@x.com") })), undefined);
  assert.equal(doubt(mail({ verified: "unknown" })), undefined);
  const to = readMailto("mailto:a@x.com,b%40x.com?subject=Hi%20you&cc=c@x.com&body=1%0A2&to=%ZZ");
  assert.deepEqual([to.recipients.length, to.cc.length, to.subject, to.text], [2, 1, "Hi you", "1\n2"]);
});

test("suggestions for what was typed before do not choose somebody else", () => {
  const found = [person("asha@x.com", "Asha Rao"), person("natasha@x.com")];
  assert.deepEqual(suggested(found, "ash", "ash", []), found);
  assert.deepEqual(suggested(found, "ash", "asha r", []), [found[0]]);
  assert.deepEqual(suggested(found, "ash", "bruno@x.com", []), []);
  assert.deepEqual(suggested(found, "ash", " ", []), []);
  assert.deepEqual(suggested(found, "", "a", []), []);
  assert.deepEqual(suggested(found, "ash", "ash", [person("ASHA@x.com")]), [found[1]]);
  // The server may know somebody by another field; its answer for exactly this text counts.
  assert.deepEqual(suggested([person("x@x.com")], "Boss", "boss", []), [person("x@x.com")]);
});

const info = (id: string, t: Partial<ThreadInfo["thread"]> = {}, more: Partial<ThreadInfo> = {}): ThreadInfo =>
  ({ unread: false, labels: [], ...more, thread: { id, place: "inbox", starred: false, muted: false, snoozed_until: null, last_at: 0, ...t } }) as ThreadInfo;

test("changes of conversations and the way back", () => {
  const all = [info("a", {}, { unread: true, labels: ["l"] }), info("b", { place: "archive", starred: true }), info("c", { snoozed_until: 5 })];
  const patches: Patch[] = [{ place: "trash" }, { read: true }, { starred: true }, { muted: true }, { snooze: 9 }, { snooze: null }, { add: ["l"], place: "archive" }, { remove: ["l", "m"] }];
  for (const p of patches) for (const t of all) assert.deepEqual(apply(apply(t, p), inverse(t, p)), t);
  assert.ok(!fits(info("a", { place: "archive" }), { view: "inbox", unread_only: false }));
  assert.ok(!fits(info("a", { snoozed_until: 10 }), { view: "inbox", unread_only: false }, 5));
  assert.ok(fits(info("a", { snoozed_until: 10 }), { view: "inbox", unread_only: false }, 15));
  assert.ok(!fits(info("a"), { view: "all", label: "l", unread_only: false }));
  assert.ok(!fits(info("a", { place: "trash" }), { view: "all", unread_only: false }));
  const many = Array.from({ length: 1201 }, (_, i): [ThreadInfo, { place: "archive" | "inbox" }] => [info(String(i)), { place: i % 2 ? "archive" : "inbox" }]);
  const r = requests(many);
  assert.ok(r.every((x) => x.ids.length <= 500));
  assert.equal(new Set(r.flatMap((x) => x.ids)).size, 1201);
  assert.deepEqual(requests([[info("a"), {}]]), []);
});

test("new mail before a long list", () => {
  const at = (id: string, last_at: number) => info(id, { last_at });
  const ids = (l: ThreadInfo[] | null) => l?.map((t) => t.thread.id).join("");
  const old = [at("d", 40), at("c", 30), at("b", 20), at("a", 10)];
  assert.equal(ids(mergeFirst([at("e", 50), at("d", 40)], old)), "edcba");
  // An old one that got an answer is there once, one that was archived elsewhere is gone.
  assert.equal(ids(mergeFirst([at("a", 60), at("c", 30)], old)), "acb");
  assert.equal(mergeFirst([at("z", 90), at("y", 80)], old), null);
  assert.equal(mergeFirst([], old), null);
});

test("a map that tells about changes", () => {
  const m = new ToldMap<string, number>();
  let told = 0;
  const stop = m.listen(() => told++);
  m.set("a", 1).set("a", 2);
  m.delete("a");
  m.delete("a"); // nothing changed
  assert.deepEqual([told, m.version], [3, 3]);
  stop();
  m.set("b", 1);
  assert.equal(told, 3);
});

test("labels inside each other", () => {
  const l = (id: string, inside: string | null = null, position = 0) => ({ id, name: id, inside, position }) as LabelRow;
  const show = (all: LabelRow[]) => tree(all).map((x) => x.label.id + x.depth).join(" ");
  assert.equal(show([l("c", "a"), l("b", null, 2), l("a", null, 1)]), "a0 c1 b0");
  assert.equal(show([l("a", "gone")]), "a0");
  assert.equal(show([l("a", "b"), l("b", "a")]).split(" ").length, 2);
});
