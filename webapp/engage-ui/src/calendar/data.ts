import { DAY, type Day, dayAt, daysBetween, utcDay, wall } from "@twodb/app-kit/lib";
import type { CalendarMemberRow, CalendarRow, EventRow, Occurrence } from "../api/engage.ts";
import type { EventLook } from "@twodb/blocks";

export type View = "day" | "week" | "month" | "list";
export const isView = (v: string | undefined): v is View => ["day", "week", "month", "list"].includes(v ?? "");

export interface Mine {
  calendar: CalendarRow;
  view: CalendarMemberRow | undefined;
  color: string;
  shown: boolean;
}
export function myCalendars(calendars: CalendarRow[], views: CalendarMemberRow[], me: string): Mine[] {
  return calendars
    .map((calendar) => {
      const view = views.find((v) => v.calendar_id === calendar.id && v.user_id === me);
      return { calendar, view, color: view?.color ?? calendar.color, shown: view?.shown ?? true };
    })
    .sort((a, b) => Number(!!a.calendar.account_id) - Number(!!b.calendar.account_id) || a.calendar.name.localeCompare(b.calendar.name));
}

/** One occurrence in an address or as a key. */
export const idOf = (o: Occurrence) => `${o.event.id}.${o.starts_at}`;

export function lookOf(e: EventRow, mine: string[]): EventLook {
  if (e.state === "cancelled") return "declined";
  const answer = e.guests.find((g) => mine.includes(g.person.address.toLowerCase()))?.answer;
  if (answer === "No") return "declined";
  return e.state === "tentative" || answer === "Waiting" || answer === "Maybe" ? "tentative" : "normal";
}

/** The first and the last day something is on. Whole days are the same in all time zones. */
export function daysOf(o: Occurrence, zone: string): [Day, Day] {
  if (o.event.all_day) return [utcDay(o.starts_at), utcDay(Math.max(o.ends_at - 1, o.starts_at))];
  return [dayAt(o.starts_at, zone), dayAt(Math.max(o.ends_at - 1, o.starts_at), zone)];
}

/** The parts of an occurrence on each day of a view, or the whole days it covers. */
export function place(o: Occurrence, zone: string, first: Day, count: number): { whole?: { from: number; to: number }; parts: { day: number; start: number; end: number }[] } {
  const [a, b] = daysOf(o, zone).map((d) => daysBetween(first, d)) as [number, number];
  if (b < 0 || a >= count) return { parts: [] };
  const [from, to] = [Math.max(0, a), Math.min(count - 1, b)];
  if (o.event.all_day || o.ends_at - o.starts_at >= DAY) return { whole: { from, to }, parts: [] };
  const minutes = (at: number) => {
    const w = wall(at, zone);
    return w.hour * 60 + w.minute;
  };
  const parts = [];
  for (let day = from; day <= to; day++) {
    const start = day === a ? minutes(o.starts_at) : 0;
    const end = day === b ? minutes(o.ends_at) || (b > a || o.ends_at > o.starts_at ? 1440 : start) : 1440;
    parts.push({ day, start, end: Math.max(end, start) });
  }
  return { parts };
}
