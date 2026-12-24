/**
 * One line for a new ticket: `pay rent tomorrow 5pm !high #home every month`.
 *
 * The server has the same rules in Rust (`plugins/tacktick/core/src/quick.rs`), and reads the line again when it is saved.
 * This is for the chips while typing. `quick.json` over there tests both, so change them together.
 */
import { addDays, addMonths, isDay, weekday, type Day } from "@twodb/app-kit/lib";
import { PRIORITIES } from "./words.ts";

export type ChipKind = "day" | "time" | "priority" | "label" | "assignee" | "board" | "repeat";
export interface Chip {
  kind: ChipKind;
  /** The first word, from 0, and the one after the last. Give them as `plain` to make them text again. */
  from: number;
  to: number;
}
export interface Line {
  /** What is left. */
  title: string;
  day?: Day;
  /** `17:00` */
  time?: string;
  priority?: string;
  labels: string[];
  assignee?: string;
  /** As typed, without the `/`. */
  board?: string;
  repeats?: string;
  /** In the order of the text. */
  chips: Chip[];
}
interface Rule {
  every: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  /** 0 is Monday. */
  days: number[];
}
type Means = { kind: Exclude<ChipKind, "repeat">; value: string } | { kind: "repeat"; rule: Rule };
interface Found {
  means: Means;
  words: number;
  /** Often a normal word, as in "the cat sat on it". It only counts if nothing but other chips comes after it. */
  weak?: boolean;
}

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const LAST = "9999-12-31";

/** The whole name or its first three letters, for some also usual others. */
function oneOf(names: string[], word: string): number | undefined {
  const usual = ({ tues: "tue", weds: "wed", thur: "thu", thurs: "thu", sept: "sep" } as Record<string, string>)[word] ?? word;
  const n = names.findIndex((n) => n === usual || n.slice(0, 3) === usual);
  return n < 0 ? undefined : n;
}
function number(word: string, most: number): number | undefined {
  const n = /^[0-9]+$/.test(word) ? Number(word) : 0;
  return n >= 1 && n <= most ? n : undefined;
}
/** `16`, `16th` */
function monthDay(word: string): number | undefined {
  const digits = word.replace(/(st|nd|rd|th)$/, "");
  return digits.length <= 2 ? number(digits, 31) : undefined;
}
/** `5pm`, `5:30pm`, `17:30`, and `5 pm` as two words. */
function time(word: string, next: string): [string, number] | undefined {
  const half = (w: string) => (w.endsWith("am") ? 0 : w.endsWith("pm") ? 12 : undefined);
  let [digits, add, words] = [word, half(word), 1];
  if (add !== undefined) digits = word.slice(0, -2);
  else if (next === "am" || next === "pm") [add, words] = [half(next), 2];
  const m = digits.match(/^([0-9]{1,2})(?::([0-9]{2}))?$/);
  if (!m || (add === undefined && !m[2])) return;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (add !== undefined) {
    if (hour < 1 || hour > 12) return;
    hour = (hour % 12) + add;
  }
  if (hour > 23 || minute > 59) return;
  return [`${two(hour)}:${two(minute)}`, words];
}
const two = (n: number) => String(n).padStart(2, "0");
/** `undefined` if it does not exist, or is after the year 9999. */
const made = (year: number, month: number, day: number): Day | undefined => {
  const d = `${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`;
  return isDay(d) ? d : undefined;
};
const plus = (d: Day, n: number): Day | undefined => {
  const left = (Date.parse(LAST) - Date.parse(d)) / 86_400_000;
  return n > left ? undefined : addDays(d, n);
};
/** 0 is Monday. */
const fromMonday = (d: Day) => (weekday(d) + 6) % 7;
const monday = (d: Day) => addDays(d, -fromMonday(d));
const yearOf = (d: Day) => Number(d.slice(0, 4));

/** This day in this month, this year or the next one in which it exists. */
function coming(today: Day, month: number, day: number): Day | undefined {
  for (let y = yearOf(today); y <= Math.min(yearOf(today) + 8, 9999); y++) {
    const d = made(y, month, day);
    if (d && d >= today) return d;
  }
}
function onOrAfter(today: Day, day: number): Day | undefined {
  return plus(today, (day - fromMonday(today) + 7) % 7);
}
/** A day in the form of the server, which knows none before 1900. */
const written = (w: string) => (/^\d{4}-\d\d-\d\d$/.test(w) && isDay(w) && w >= "1900" ? w : undefined);

/** A day at the start of these words, how many words it has, and whether it is weak. */
function aDay(w: string[], today: Day): [Day, number, boolean?] | undefined {
  const at = (i: number) => w[i] ?? "";
  const strong = (d: Day | undefined, words: number): [Day, number] | undefined => (d ? [d, words] : undefined);
  switch (at(0)) {
    case "today":
      return strong(today, 1);
    case "tomorrow":
    case "tmr":
    case "tmrw":
      return strong(plus(today, 1), 1);
    case "in": {
      const n = at(1) === "a" ? 1 : number(at(1), 999);
      if (!n) return;
      if (/^days?$/.test(at(2))) return strong(plus(today, n), 3);
      if (/^weeks?$/.test(at(2))) return strong(plus(today, 7 * n), 3);
      if (!/^months?$/.test(at(2))) return;
      const last = yearOf(today) * 12 + Number(today.slice(5, 7)) - 1 + n;
      return last >= 10_000 * 12 ? undefined : strong(addMonths(today, n), 3);
    }
    case "next": {
      if (at(1) === "week") return strong(plus(monday(today), 7), 2);
      if (at(1) === "month") return strong(yearOf(today) === 9999 && today.slice(5, 7) === "12" ? undefined : addMonths(today.slice(0, 8) + "01", 1), 2);
      if (at(1) === "year") return strong(yearOf(today) === 9999 ? undefined : made(yearOf(today) + 1, 1, 1), 2);
      // The one in the next week, not the coming one.
      const n = oneOf(WEEKDAYS, at(1));
      return n === undefined ? undefined : strong(plus(monday(today), 7 + n), 2);
    }
    case "this": {
      const n = oneOf(WEEKDAYS, at(1));
      return n === undefined ? undefined : strong(onOrAfter(today, n), 2);
    }
  }
  const n = oneOf(WEEKDAYS, at(0));
  if (n !== undefined) {
    const d = onOrAfter(today, n);
    return d ? [d, 1, ["sat", "sun", "wed"].includes(at(0))] : undefined;
  }
  if (written(at(0))) return strong(at(0), 1);
  let [m, d] = [oneOf(MONTHS, at(0)), monthDay(at(1))];
  if (m === undefined) [m, d] = [oneOf(MONTHS, at(1)), monthDay(at(0))];
  if (m === undefined || d === undefined) return;
  if (/^2\d{3}$/.test(at(2))) return strong(made(Number(at(2)), m + 1, d), 3);
  return strong(coming(today, m + 1, d), 2);
}

/** `every day`, `every 2 weeks`, `every mon, wed and fri`, `every weekday`, `monthly` */
function aRepeat(w: string[]): Found | undefined {
  const at = (i: number) => w[i] ?? "";
  const unit = (word: string): Rule["every"] | undefined => (/^days?$/.test(word) ? "DAILY" : /^weeks?$/.test(word) ? "WEEKLY" : /^months?$/.test(word) ? "MONTHLY" : /^years?$/.test(word) ? "YEARLY" : undefined);
  const found = (every: Rule["every"], interval: number, words: number, days: number[] = []): Found => ({ means: { kind: "repeat", rule: { every, interval, days } }, words });
  if (["daily", "weekly", "monthly", "yearly"].includes(at(0))) return { ...found(at(0).toUpperCase() as Rule["every"], 1, 1), weak: true };
  if (at(0) !== "every") return;
  const one = unit(at(1));
  if (one) return found(one, 1, 2);
  const n = at(1) === "other" ? 2 : number(at(1), 999);
  if (n) {
    const u = unit(at(2));
    return u && found(u, n, 3);
  }
  if (/^weekdays?$/.test(at(1))) return found("WEEKLY", 1, 2, [0, 1, 2, 3, 4]);
  const days = new Set<number>();
  let words = 1;
  for (;;) {
    // "mon,wed" is one word.
    const and = words > 1 && at(words) === "and" ? 1 : 0;
    const some = at(words + and).split(",").map((d) => oneOf(WEEKDAYS, d));
    if (some.includes(undefined)) break;
    for (const d of some) days.add(d!);
    words += and + 1;
  }
  return days.size ? found("WEEKLY", 1, words, [...days].sort()) : undefined;
}

/** What begins with the first word. `raw` is as typed, `w` in small letters and without a `,` at the end. */
function look(raw: string[], w: string[], today: Day): Found | undefined {
  const [first, word] = [raw[0]!, w[0]!];
  const found = (kind: Exclude<ChipKind, "repeat">, value: string, words = 1): Found => ({ means: { kind, value }, words });
  if (first.startsWith("!")) {
    const priority = /^!{1,4}$/.test(first) ? PRIORITIES[first.length - 1] : PRIORITIES.find((p) => "!" + p === word);
    return priority ? found("priority", priority) : undefined;
  }
  const typed = first.slice(0, word.length);
  // `#42` is more likely the number of something.
  if (typed.startsWith("#")) return /^[0-9#]*$/.test(typed) ? undefined : found("label", typed.slice(1));
  if (/^@[^@]+$/.test(typed)) return found("assignee", typed.slice(1));
  if (typed.startsWith("/")) return /^\/[0-9a-z]{2,5}$/i.test(typed) ? found("board", typed.slice(1)) : undefined;
  const repeat = aRepeat(w);
  if (repeat) return repeat;
  // "on friday", "at 5pm": the small word goes with it.
  const small = ["on", "by", "at", "due"].includes(word) && w.length > 1 ? 1 : 0;
  const rest = w.slice(small);
  const t = time(rest[0]!, rest[1] ?? "");
  if (t) return found("time", t[0], t[1] + small);
  const d = aDay(rest, today);
  return d ? { ...found("day", d[0], d[1] + small), weak: !!d[2] && !small } : undefined;
}

/** Words as Rust splits them. */
export const wordsOf = (text: string): string[] => text.split(/[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/).filter(Boolean);
const lower = (w: string) => w.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Reads a line. Words in `plain` stay text. If something is there twice, the last one counts and the others stay text;
 * labels can be there several times.
 */
export function readLine(text: string, today: Day, plain: number[] = []): Line {
  const raw = wordsOf(text);
  const small = raw.map((w) => lower(w.replace(/[,.;:?!)]+$/, "")));
  const all: { chip: Chip; f: Found }[] = [];
  for (let i = 0; i < raw.length; ) {
    let end = i;
    while (end < raw.length && !plain.includes(end)) end++;
    const f = i < end ? look(raw.slice(i, end), small.slice(i, end), today) : undefined;
    if (f) all.push({ chip: { kind: f.means.kind, from: i, to: i + f.words }, f });
    i += f?.words ?? 1;
  }
  let onlyChipsFrom = raw.length;
  const kept: typeof all = [];
  for (const x of all.reverse()) {
    const { kind, from, to } = x.chip;
    const twice = kind !== "label" && kept.some((k) => k.chip.kind === kind);
    if (twice || (x.f.weak && to !== onlyChipsFrom)) continue;
    if (to === onlyChipsFrom) onlyChipsFrom = from;
    kept.unshift(x);
  }
  const line: Line = { title: "", labels: [], chips: kept.map((k) => k.chip) };
  let rule: Rule | undefined;
  for (const { f: { means: m } } of kept) {
    if (m.kind === "repeat") rule = m.rule;
    else if (m.kind !== "label") line[m.kind] = m.value;
    else if (!line.labels.some((l) => l.toLowerCase() === m.value.toLowerCase())) line.labels.push(m.value);
  }
  // Something that repeats, or has a time, needs a day.
  if (!line.day && rule) line.day = rule.days.length ? firstOf(rule.days, today) : today;
  else if (!line.day && line.time) line.day = today;
  if (rule) line.repeats = `FREQ=${rule.every}${rule.interval > 1 ? `;INTERVAL=${rule.interval}` : ""}${rule.days.length ? `;BYDAY=${rule.days.map((d) => DAYS[d]).join(",")}` : ""}`;
  line.title = raw.filter((_, i) => !line.chips.some((c) => i >= c.from && i < c.to)).join(" ");
  return line;
}
function firstOf(days: number[], today: Day): Day | undefined {
  for (let n = 0; n < 7; n++) {
    const d = plus(today, n);
    if (d && days.includes(fromMonday(d))) return d;
  }
}

/** The positions of the words that stay text, after something else in the line was changed. */
export function movePlain(before: string, now: string, plain: number[]): number[] {
  const [a, b] = [wordsOf(before), wordsOf(now)];
  let [first, last] = [0, 0];
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  while (last < a.length - first && last < b.length - first && a[a.length - 1 - last] === b[b.length - 1 - last]) last++;
  return plain.flatMap((p) => (p < first ? [p] : p >= a.length - last ? [p + b.length - a.length] : []));
}
