/** Days in lists, and habits. */
import { addDays, addMonths, daysBetween, startOfWeek, weekday, type Day } from "@twodb/app-kit/lib";
import type { HabitInfo, HabitRow, Schedule, TicketInfo } from "../api/tacktick.ts";
import { DAY_NAMES } from "./repeat.ts";
import { isClosed } from "./words.ts";

/** `Today`, `Tomorrow`, `Yesterday`, a day of this week by its name, otherwise the date. */
export function dayName(d: Day, today: Day, show: (d: Day) => string): string {
  const n = daysBetween(today, d);
  if (n >= -1 && n <= 1) return ["Yesterday", "Today", "Tomorrow"][n + 1]!;
  return n > 1 && n < 7 ? DAY_NAMES[(weekday(d) + 6) % 7]! : show(d);
}
/** The end of a ticket before today, while it is open. */
export const isLate = (t: TicketInfo, today: Day) => !isClosed(t.kind) && !!t.ticket.due_on && t.ticket.due_on < today;

export interface Part<T> {
  id: string;
  title: string;
  late?: boolean;
  items: T[];
}
/** Tickets that are sorted by day, with a title for each day. All late ones are together. */
export function byDay(tickets: TicketInfo[], today: Day, name: (d: Day) => string, dayOf: (t: TicketInfo) => Day | null = (t) => t.ticket.due_on, late = true): Part<TicketInfo>[] {
  const out: Part<TicketInfo>[] = [];
  for (const t of tickets) {
    const d = dayOf(t);
    const over = late && !!d && d < today;
    const id = over ? "late" : (d ?? "none");
    if (out.at(-1)?.id !== id) out.push({ id, title: over ? "Overdue" : d ? name(d) : "Without a day", late: over || undefined, items: [] });
    out.at(-1)!.items.push(t);
  }
  return out;
}

/** The whole weeks around a month. */
export function monthDays(month: Day, weekStarts: number): Day[] {
  const first = month.slice(0, 8) + "01";
  const start = startOfWeek(first, weekStarts);
  const end = addDays(startOfWeek(addDays(addMonths(first, 1), -1), weekStarts), 6);
  return Array.from({ length: daysBetween(start, end) + 1 }, (_, i) => addDays(start, i));
}
/** The days a ticket is on: from its start to when it is due. `null` without any. */
export function spanOf(t: TicketInfo): [Day, Day] | null {
  const { starts_on: a, due_on: b } = t.ticket;
  if (!a && !b) return null;
  return a && b && a > b ? [b, a] : [a ?? b!, b ?? a!];
}

export function showSchedule(s: Schedule): string {
  if (s === "Daily") return "Every day";
  if ("Weekdays" in s) return s.Weekdays.days.length === 7 ? "Every day" : `On ${[...s.Weekdays.days].sort().map((d) => DAY_NAMES[d - 1]!.slice(0, 3)).join(", ")}`;
  if ("TimesAWeek" in s) return s.TimesAWeek.times === 1 ? "Once a week" : `${s.TimesAWeek.times} times a week`;
  if ("Every" in s) return s.Every.days === 1 ? "Every day" : `Every ${s.Every.days} days`;
  return `On day ${s.Monthly.day} of each month`;
}
/** What a streak is counted in. */
export function streakIn(s: Schedule, n: number): string {
  const unit = s === "Daily" || "Weekdays" in s ? "day" : "TimesAWeek" in s ? "week" : "Every" in s ? "time" : "month";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
/** The last year in columns of a week, with the newest at the end. */
export function yearOf(h: HabitInfo, today: Day, weekStarts: number, show: (d: Day) => string): { weeks: ({ id: string; part: number; title: string } | null)[][]; months: { week: number; name: string }[]; done: number } {
  const counts = new Map(h.days.map((d) => [d.day, d.count]));
  const start = addDays(startOfWeek(today, weekStarts), -52 * 7);
  const target = Math.max(1, h.habit.target);
  let done = 0;
  const weeks = Array.from({ length: 53 }, (_, w) =>
    Array.from({ length: 7 }, (_, n) => {
      const d = addDays(start, w * 7 + n);
      if (d > today || d < h.habit.starts_on) return null;
      const count = counts.get(d) ?? 0;
      if (count >= target) done++;
      return { id: d, part: Math.min(1, count / target), title: `${show(d)}: ${count} of ${target}` };
    }),
  );
  const months: { week: number; name: string }[] = [];
  for (let w = 0; w < 53; w++) {
    const d = addDays(start, w * 7);
    const before = months.at(-1);
    const name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(d.slice(5, 7)) - 1]!;
    // The first one may be too short for its name.
    if (before?.name !== name) before && w - before.week < 3 ? (months[months.length - 1] = { week: w, name }) : months.push({ week: w, name });
  }
  if (months.length && 53 - months.at(-1)!.week < 2) months.pop();
  return { weeks, months, done };
}
export const newHabit = (id: string, owner: string, today: Day): HabitRow => ({ id, owner_id: owner, name: "", color: "#3f8a5c", schedule: "Daily", target: 1, goal_streak: null, remind_at: null, starts_on: today, archived: false, place: "" });
/** After a check-in, or after one was taken back. */
export function withCount(h: HabitInfo, day: Day, by: 1 | -1): HabitInfo {
  const now = h.days.find((d) => d.day === day)?.count ?? 0;
  const count = Math.max(0, now + by);
  return { ...h, total: h.total + count - now, days: [...h.days.filter((d) => d.day !== day), ...(count ? [{ day, count }] : [])] };
}
