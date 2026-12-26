const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const DAY = 86_400_000;
/** `Today, 14:05`, or `Wed, 24 Dec, 14:05`. */
export function when(at: number, now = Date.now()): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const name = at >= midnight ? "Today" : at >= new Date(midnight - DAY / 2).setHours(0, 0, 0, 0) ? "Yesterday" : day.format(at);
  return `${name}, ${time.format(at)}`;
}
export const count = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export function daysLeft(until: number, now = Date.now()): string {
  const days = Math.ceil((until - now) / DAY);
  return days <= 0 ? "is deleted today" : `is deleted in ${count(days, "day")}`;
}
/** `Anna, Ben and Cleo`. */
export const list = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);
