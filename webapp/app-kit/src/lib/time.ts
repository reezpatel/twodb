/** Dates and times in any time zone, without a library. */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Wall {
  year: number;
  /** From 1. */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    formats.set(zone, f);
  }
  return f;
}
export function isZone(zone: string): boolean {
  try {
    format(zone);
    return true;
  } catch {
    return false;
  }
}
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** What clock and calendar show there. */
export function wall(at: number, zone: string): Wall {
  const p: Record<string, number> = {};
  for (const { type, value } of format(zone).formatToParts(at)) p[type] = Number(value);
  return { year: p["year"]!, month: p["month"]!, day: p["day"]!, hour: p["hour"]!, minute: p["minute"]! };
}
const utc = (w: Wall) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);

/** The other way. A time that is skipped when the clocks change becomes the one an hour later. */
export function instant(w: Wall, zone: string): number {
  const wanted = utc(w);
  const offset = (at: number) => utc(wall(at, zone)) - Math.floor(at / MINUTE) * MINUTE;
  const before = wanted - offset(wanted - DAY);
  if (utc(wall(before, zone)) === wanted) return before;
  const after = wanted - offset(wanted + DAY);
  return utc(wall(after, zone)) === wanted ? after : before;
}

/** A day as `2026-12-24`, which can be compared and sorted. */
export type Day = string;
const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (w: Pick<Wall, "year" | "month" | "day">): Day => `${String(w.year).padStart(4, "0")}-${two(w.month)}-${two(w.day)}`;
export const dayAt = (at: number, zone: string): Day => dayOf(wall(at, zone));
export const isDay = (d: string): boolean => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
/** Midnight UTC, as whole days are saved. */
export const dayUtc = (d: Day): number => Date.parse(d + "T00:00:00Z");
export const utcDay = (at: number): Day => new Date(at).toISOString().slice(0, 10);
export const addDays = (d: Day, n: number): Day => utcDay(dayUtc(d) + n * DAY);
export const daysBetween = (a: Day, b: Day): number => Math.round((dayUtc(b) - dayUtc(a)) / DAY);
/** 0 is Sunday. */
export const weekday = (d: Day): number => new Date(dayUtc(d)).getUTCDay();
export function startOfWeek(d: Day, first: number): Day {
  return addDays(d, -((weekday(d) - first + 7) % 7));
}
export function addMonths(d: Day, n: number): Day {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return utcDay(Date.UTC(y, m - 1 + n, Math.min(day, last)));
}

export function atTime(day: Day, time: string, zone: string): number {
  const [year, month, d] = day.split("-").map(Number) as [number, number, number];
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return instant({ year, month, day: d, hour, minute }, zone);
}
/** `09:30`, for a field. */
export function timeField(at: number, zone: string): string {
  const w = wall(at, zone);
  return `${two(w.hour)}:${two(w.minute)}`;
}

/** The first of the week by its name in the settings. */
export const firstWeekday = (name?: string): number => {
  const n = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf((name ?? "").toLowerCase());
  return n < 0 ? 1 : n;
};

/** Formats for people. */
export function shows(zone: string) {
  const make = (o: Intl.DateTimeFormatOptions, z = zone) => {
    const f = new Intl.DateTimeFormat(undefined, { ...o, timeZone: z });
    return (at: number) => f.format(at);
  };
  const [time, dayMonth, date, full, long, monthYear, week, longDay] = [
    make({ hour: "numeric", minute: "2-digit" }),
    make({ day: "numeric", month: "short" }),
    make({ dateStyle: "medium" }),
    make({ dateStyle: "medium", timeStyle: "short" }),
    make({ weekday: "long", day: "numeric", month: "long" }, "UTC"),
    make({ month: "long", year: "numeric" }, "UTC"),
    make({ weekday: "short" }, "UTC"),
    make({ weekday: "short", day: "numeric", month: "short" }, "UTC"),
  ];
  return {
    time,
    full,
    /** Short, for lists: the time today, otherwise the day. */
    short: (at: number, now = Date.now()) => {
      const [a, b] = [wall(at, zone), wall(now, zone)];
      return dayOf(a) === dayOf(b) ? time(at) : a.year === b.year ? dayMonth(at) : date(at);
    },
    // Of a day, whatever the time zone.
    day: (d: Day) => long(dayUtc(d)),
    shortDay: (d: Day) => longDay(dayUtc(d)),
    month: (d: Day) => monthYear(dayUtc(d)),
    weekday: (d: Day) => week(dayUtc(d)),
  };
}
export type Shows = ReturnType<typeof shows>;
