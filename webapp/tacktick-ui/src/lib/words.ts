/** The words of the contract, and how people read them. */
export const PRIORITIES = ["low", "medium", "high", "urgent"];
export const SIZES = ["xs", "s", "m", "l", "xl", "xxl"];
export const KINDS = ["backlog", "todo", "doing", "done", "cancelled"];
export const KIND_NAMES: Record<string, string> = { backlog: "Backlog: for later", todo: "To do", doing: "Being done", done: "Done", cancelled: "Cancelled" };
export const PRIORITY_NAMES: Record<string, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
export const FIELD_KINDS: Record<string, string> = { text: "Text", number: "Number", day: "Day", choice: "Choice", checkbox: "Checkbox", link: "Link" };
export const isClosed = (kind: string) => kind === "done" || kind === "cancelled";

/** `2 h 30 min` */
export function showMinutes(n: number): string {
  const [h, m] = [Math.floor(n / 60), n % 60];
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}
/** Reads `2h 30m`, `1.5 h`, `90 min`, `1:30`, `90`. `undefined` if it is none of them. */
export function readMinutes(text: string): number | undefined {
  const t = text.trim().toLowerCase().replace(",", ".");
  const clock = t.match(/^(\d{1,5}):([0-5]\d)$/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const m = t.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|hours?))?\s*(?:(\d+)\s*(?:m|mins?|minutes?)?)?$/);
  if (!m || (m[1] === undefined && m[2] === undefined)) return;
  return Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0);
}

/** The sum of a column: points and time are added up, sizes are counted, e.g. `3 S · 2 M · 1 XL`. */
export function totals(tickets: { points: number | null; minutes: number | null; size: string | null }[], board: { points: boolean; times: boolean; sizes: boolean }): string {
  const sum = (f: "points" | "minutes") => tickets.reduce((n, t) => n + (t[f] ?? 0), 0);
  const out: string[] = [];
  const points = Math.round(sum("points") * 100) / 100;
  if (board.points && points) out.push(points === 1 ? "1 point" : `${points} points`);
  if (board.times && sum("minutes")) out.push(showMinutes(sum("minutes")));
  if (board.sizes) for (const s of SIZES) ((n) => n && out.push(`${n} ${s.toUpperCase()}`))(tickets.filter((t) => t.size === s).length);
  return out.join(" · ");
}
/** A short name for a board: the first letters of its words, or of its only one. */
export function suggestPrefix(name: string, taken: string[]): string {
  const words = name.normalize("NFD").replace(/[^A-Za-z0-9\s]/g, "").toUpperCase().split(/\s+/).filter(Boolean);
  const base = words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 5) : (words[0] ?? "").slice(0, 4);
  if (base.length < 2) return "";
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 100; n++) {
    const next = base.slice(0, 5 - String(n).length) + n;
    if (!taken.includes(next)) return next;
  }
  return "";
}
/** As many as there are, or at least so many. */
export const howMany = (n: number, more: boolean) => (more ? `${n}+` : String(n));
