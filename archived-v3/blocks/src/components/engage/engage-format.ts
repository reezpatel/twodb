/** Fixed "now" so every story renders the same day. */
export const ENGAGE_NOW = new Date("2025-05-03T10:30:00");

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function toDate(value: string): Date {
  return new Date(value.length === 10 ? `${value}T00:00:00` : value);
}
export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function timeLabel(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function sameDay(a: Date, b: Date): boolean {
  return dateKey(a) === dateKey(b);
}

/** List timestamp: time today, "May 2" this year, "May 2, 2024" before. */
export function listTime(iso: string, now: Date = ENGAGE_NOW): string {
  const d = toDate(iso);
  if (sameDay(d, now)) return timeLabel(d);
  if (d.getFullYear() === now.getFullYear()) return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}
export function longTime(iso: string): string {
  const d = toDate(iso);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()} · ${timeLabel(d)}`;
}
export function dayHeading(d: Date, now: Date = ENGAGE_NOW): string {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const prefix = sameDay(d, now) ? "Today · " : sameDay(d, tomorrow) ? "Tomorrow · " : "";
  return `${prefix}${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
export function addDays(d: Date, n: number): Date {
  const next = new Date(d);
  next.setDate(d.getDate() + n);
  return next;
}
export function startOfWeek(d: Date): Date {
  return addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay());
}
/** 6-row month grid (42 days) starting on Sunday. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = addDays(first, -first.getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
export function eventTimeRange(start: string, end: string, allDay: boolean): string {
  if (allDay) return "All day";
  return `${timeLabel(toDate(start))} – ${timeLabel(toDate(end))}`;
}
export function syncAgo(iso: string | undefined, now: Date = ENGAGE_NOW): string {
  if (!iso) return "Never synced";
  const mins = Math.max(0, Math.round((now.getTime() - toDate(iso).getTime()) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
