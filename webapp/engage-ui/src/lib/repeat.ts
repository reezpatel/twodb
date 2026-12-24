/** The repeating the form can show, from and to an RRULE. */
import { atTime, type Day, dayOf, dayUtc, isDay, utcDay, wall, weekday } from "@twodb/app-kit/lib";

export type Every = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export interface Repeat {
  every: Every;
  interval: number;
  /** For weeks: 0 is Sunday. */
  days: number[];
  ends: { kind: "never" } | { kind: "count"; count: number } | { kind: "until"; day: Day };
}
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Null for a rule the form cannot show, such as the last Friday of a month. It is then kept as it is. */
export function readRepeat(rule: string, zone: string): Repeat | null {
  const out: Repeat = { every: "DAILY", interval: 1, days: [], ends: { kind: "never" } };
  let every = false;
  for (const part of rule.replace(/^RRULE:/i, "").split(";").filter(Boolean)) {
    const [name = "", value = ""] = part.toUpperCase().split("=");
    if (name === "FREQ" && ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(value)) [out.every, every] = [value as Every, true];
    else if (name === "INTERVAL" && /^[1-9]\d{0,2}$/.test(value)) out.interval = Number(value);
    else if (name === "COUNT" && /^[1-9]\d{0,3}$/.test(value)) out.ends = { kind: "count", count: Number(value) };
    else if (name === "UNTIL" && /^\d{8}(T\d{6}Z?)?$/.test(value)) {
      const date = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
      const at = value.endsWith("Z") ? Date.parse(`${date}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}Z`) : dayUtc(date);
      if (!isDay(date) || Number.isNaN(at)) return null;
      out.ends = { kind: "until", day: value.endsWith("Z") ? dayOf(wall(at, zone)) : date };
    } else if (name === "BYDAY" && value.split(",").every((d) => DAYS.includes(d))) out.days = value.split(",").map((d) => DAYS.indexOf(d));
    else if (name === "WKST") continue;
    else return null;
  }
  return every && (out.days.length === 0 || out.every === "WEEKLY") ? out : null;
}

/** `start` is the first day; the last one counts until its end in the time zone of the event. */
export function writeRepeat(r: Repeat, start: Day, allDay: boolean, zone: string): string {
  const parts = [`FREQ=${r.every}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.every === "WEEKLY") {
    const days = r.days.length ? r.days : [weekday(start)];
    parts.push("BYDAY=" + [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d]).join(","));
  }
  if (r.ends.kind === "count") parts.push(`COUNT=${r.ends.count}`);
  if (r.ends.kind === "until") {
    const plain = (s: string) => s.replace(/[-:]/g, "").replace(/\.\d+/, "");
    parts.push("UNTIL=" + (allDay ? plain(r.ends.day) : plain(new Date(atTime(r.ends.day, "23:59", zone)).toISOString())));
  }
  return parts.join(";");
}

export function describeRepeat(rule: string, zone: string, name: (d: Day) => string): string {
  const r = readRepeat(rule, zone);
  if (!r) return "Repeats in a special way";
  const word = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[r.every];
  let text = r.interval === 1 ? `Every ${word}` : `Every ${r.interval} ${word}s`;
  // The 4th of January 2026 was a Sunday.
  if (r.days.length) text += " on " + r.days.map((d) => name(utcDay(dayUtc("2026-01-04") + d * 86_400_000))).join(", ");
  if (r.ends.kind === "count") text += `, ${r.ends.count} times`;
  if (r.ends.kind === "until") text += `, until ${r.ends.day}`;
  return text;
}
