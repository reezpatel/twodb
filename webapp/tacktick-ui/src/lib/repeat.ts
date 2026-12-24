/** Repeating tickets: the form for a rule such as `FREQ=WEEKLY;BYDAY=MO`. What follows from a rule is only known to the server. */
import { isDay, type Day } from "@twodb/app-kit/lib";

export interface Repeat {
  every: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  /** For weeks: 0 is Monday. */
  days: number[];
  /** For months and years. */
  monthDay?: number;
  ends: { kind: "never" } | { kind: "count"; count: number } | { kind: "until"; day: Day };
}
const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const UNITS = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" };

export function readRepeat(rule: string): Repeat | undefined {
  const p = Object.fromEntries(rule.split(";").map((x) => x.split("=", 2))) as Record<string, string | undefined>;
  if (!p["FREQ"] || !Object.hasOwn(UNITS, p["FREQ"])) return;
  const until = p["UNTIL"]?.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
  return {
    every: p["FREQ"] as Repeat["every"],
    interval: Number(p["INTERVAL"] ?? 1),
    days: (p["BYDAY"]?.split(",") ?? []).map((d) => DAYS.indexOf(d)).filter((d) => d >= 0),
    monthDay: p["BYMONTHDAY"] ? Number(p["BYMONTHDAY"]) : undefined,
    ends: until && isDay(until) ? { kind: "until", day: until } : p["COUNT"] ? { kind: "count", count: Number(p["COUNT"]) } : { kind: "never" },
  };
}
export function writeRepeat(r: Repeat): string {
  const out = [`FREQ=${r.every}`];
  if (r.interval > 1) out.push(`INTERVAL=${r.interval}`);
  if (r.every === "WEEKLY" && r.days.length) out.push(`BYDAY=${[...r.days].sort().map((d) => DAYS[d]).join(",")}`);
  if (r.monthDay && (r.every === "MONTHLY" || r.every === "YEARLY")) out.push(`BYMONTHDAY=${r.monthDay}`);
  if (r.ends.kind === "count") out.push(`COUNT=${r.ends.count}`);
  if (r.ends.kind === "until") out.push(`UNTIL=${r.ends.day.replaceAll("-", "")}`);
  return out.join(";");
}
/** `Every 2 weeks on Mon, Wed` */
export function showRepeat(rule: string, day: (d: Day) => string = (d) => d): string {
  const r = readRepeat(rule);
  if (!r) return rule;
  const weekdays = r.every === "WEEKLY" && r.interval === 1 && r.days.join() === "0,1,2,3,4";
  const base = weekdays ? "Every weekday" : r.interval > 1 ? `Every ${r.interval} ${UNITS[r.every]}s` : `Every ${UNITS[r.every]}`;
  const on = weekdays || !r.days.length ? "" : ` on ${r.days.map((d) => DAY_NAMES[d]!.slice(0, 3)).join(", ")}`;
  const the = r.monthDay && r.every === "MONTHLY" ? ` on day ${r.monthDay}` : "";
  const end = r.ends.kind === "count" ? `, ${r.ends.count === 1 ? "for the last time" : `${r.ends.count} times`}` : r.ends.kind === "until" ? `, until ${day(r.ends.day)}` : "";
  return base + on + the + end;
}
