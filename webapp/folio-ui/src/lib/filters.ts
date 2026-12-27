import type { FilterCondition, FilterGroup } from "@twodb/blocks";
import type { Cell, ColumnInfo, Filter, FilterValue, Group, RowInfo } from "../api/folio.ts";
import { dayOfTime, hasChoices, hasPeople, idsIn, isDays, isFixed, isWords, kindOf, likeOf, sameCell, showDay, timeText, type KindName, type Names } from "./cells.ts";

export type Part = FilterCondition<FilterValue>;
export type Parts = FilterGroup<FilterValue>;
const isGroup = (p: Part | Parts): p is Parts => "parts" in p;

const ALWAYS = [["empty", "is empty"], ["not_empty", "is not empty"]];
/** The conditions of the server for each type, with their names here. */
export function howsFor(kind: KindName): { id: string; name: string }[] {
  const all =
    isWords(kind) ? [["contains", "contains"], ["contains_not", "does not contain"], ["is", "is"], ["is_not", "is not"], ["starts_with", "starts with"], ...ALWAYS]
    : kind === "Number" ? [["is", "="], ["is_not", "≠"], ["more", ">"], ["from", "≥"], ["less", "<"], ["to", "≤"], ...ALWAYS]
    : kind === "Checkbox" ? [["is", "is"]]
    : isDays(kind) ? [["is", "is"], ["is_not", "is not"], ["less", "is before"], ["to", "is up to"], ["more", "is after"], ["from", "is from"], ...ALWAYS]
    : kind === "Choice" || kind === "CreatedBy" || kind === "EditedBy" ? [["any_of", "is any of"], ["none_of", "is none of"], ...ALWAYS]
    : hasChoices(kind) || kind === "People" || kind === "Relation" ? [["any_of", "has any of"], ["all_of", "has all of"], ["none_of", "has none of"], ["is", "is exactly"], ["is_not", "is not exactly"], ...ALWAYS]
    : kind === "Files" ? ALWAYS
    : [];
  return all.map(([id, name]) => ({ id: id!, name: name! }));
}
/** One name for conditions that mean the same. */
function oneHow(kind: KindName, how: string, value?: FilterValue | null): string {
  if (!hasChoices(kind) && !hasPeople(kind) && kind !== "Relation") return how;
  const one = kind === "Choice" || kind === "CreatedBy" || kind === "EditedBy";
  const few = !value || typeof value === "string" || !("Fixed" in value) || idsIn(value.Fixed).length < 2;
  if (how === "contains" || (one && few && (how === "is" || how === "all_of"))) return "any_of";
  if (how === "contains_not" || (one && few && how === "is_not")) return "none_of";
  return how;
}
export const needsValue = (how: string) => how !== "empty" && how !== "not_empty";
export function startOf(c: ColumnInfo): Part {
  const kind = likeOf(c);
  return { field: c.id, how: howsFor(kind)[0]!.id, value: kind === "Checkbox" ? { Fixed: { Yes: true } } : isDays(kind) ? { FromToday: 0 } : undefined };
}
/** As the editor shows it. */
export function toParts(f: Filter | null | undefined, columns: readonly ColumnInfo[]): Parts {
  const part = (f: Filter): Part | Parts => {
    if ("One" in f) {
      const c = columns.find((c) => c.id === f.One.column);
      return { field: f.One.column, how: c ? oneHow(likeOf(c), f.One.how, f.One.value) : f.One.how, value: f.One.value ?? undefined };
    }
    return "All" in f ? { all: true, parts: f.All.map(part) } : { all: false, parts: f.Any.map(part) };
  };
  if (!f) return { all: true, parts: [] };
  const p = part(f);
  return isGroup(p) ? p : { all: true, parts: [p] };
}
function isWhole(p: Part): boolean {
  const v = p.value;
  if (!needsValue(p.how)) return true;
  if (v === undefined || v === null) return false;
  if (typeof v === "string" || "FromToday" in v) return true;
  return "Text" in v.Fixed ? v.Fixed.Text.trim() !== "" : "Many" in v.Fixed ? v.Fixed.Many.length > 0 : true;
}
/** As the server wants it. What has no value yet is left out, so it does not hide anything. */
export function toFilter(g: Parts): Filter | null {
  const all = g.parts.flatMap((p): Filter[] => {
    if (!isGroup(p)) return isWhole(p) ? [{ One: { column: p.field, how: p.how, value: needsValue(p.how) ? (p.value ?? null) : null } }] : [];
    const f = toFilter(p);
    return f ? [f] : [];
  });
  return !all.length ? null : g.all ? { All: all } : { Any: all };
}
export const countOf = (f: Filter | null | undefined): number => (!f ? 0 : "One" in f ? 1 : ("All" in f ? f.All : f.Any).reduce((n, x) => n + countOf(x), 0));
/** What is said where no row is. */
export const noRows = (filter: Filter | null | undefined) => (filter ? "No row fits the filter or search." : "There is no row yet. Make the first one with “New”.");
export const both = (a: Filter | null | undefined, b: Filter | null | undefined): Filter | null => (a && b ? { All: [a, b] } : (a ?? b ?? null));
export const one = (column: string, how: string, value?: FilterValue): Filter => ({ One: { column, how, value: value ?? null } });

/** Rows on these days, also those that began before or go on after them. */
export function inDays(from: string, to: string | null | undefined, first: string, last: string): Filter {
  const at = (c: string, how: string, day: string) => one(c, how, { Fixed: { Text: day } });
  if (!to) return { All: [at(from, "from", first), at(from, "to", last)] };
  return { All: [at(from, "to", last), { Any: [at(from, "from", first), at(to, "from", first)] }] };
}

//== Groups
/** Something that stays the same for the same group. */
export const groupKey = (value: Cell | null | undefined) => (value ? JSON.stringify(value) : "none");
/** The first day of the period with this day. Weeks begin on Monday, as on the server. */
export function periodOf(day: string, by: string | null | undefined): string {
  if (by === "month") return day.slice(0, 8) + "01";
  if (by === "year") return day.slice(0, 5) + "01-01";
  if (by !== "week") return day;
  const at = Date.parse(day);
  return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}
const month = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
export function groupName(c: ColumnInfo, by: string | null | undefined, value: Cell | null | undefined, names: Names): string {
  if (!value) return `No ${c.name}`;
  const kind = likeOf(c);
  if ("Problem" in value) return value.Problem;
  if ("Yes" in value) return value.Yes ? "Checked" : "Not checked";
  if ("Number" in value) return value.Number.toLocaleString("en", { maximumFractionDigits: 6 });
  const id = idsIn(value)[0] ?? "";
  if (hasChoices(kind)) return c.choices.find((x) => x.id === id)?.name ?? "Unknown";
  if (hasPeople(kind)) return names.person(id);
  if (isDays(kind)) return by === "year" ? id.slice(0, 4) : by === "month" ? month.format(Date.parse(id)) : by === "week" ? `Week of ${showDay(id)}` : showDay(id);
  return id;
}
/** Whether rows can go into another group by hand. */
export const canRegroup = (c: ColumnInfo) => !isFixed(c);
/** The cell after its row went from one group into another. With several values, only that of the old group is exchanged. */
export function regrouped(c: ColumnInfo, by: string | null | undefined, cell: Cell | null | undefined, from: Cell | null | undefined, to: Cell | null | undefined): Cell | undefined {
  const kind = kindOf(c.settings);
  if (!to) {
    const rest = kind === "Choices" || kind === "People" ? idsIn(cell).filter((i) => !idsIn(from).includes(i)) : [];
    return rest.length ? { Many: rest } : undefined;
  }
  if (kind === "Choices" || kind === "People") return { Many: [...new Set([...idsIn(cell).filter((i) => !idsIn(from).includes(i)), ...idsIn(to)])] };
  if (kind === "Checkbox") return "Yes" in to && to.Yes ? { Yes: true } : undefined;
  if (!isDays(kind)) return to;
  const day = idsIn(to)[0]!;
  const old = !cell ? undefined : "Time" in cell ? dayOfTime(cell.Time) : idsIn(cell)[0];
  // It is in this month already.
  if (old && periodOf(old, by) === day) return cell ?? undefined;
  return onDay(kind, cell, day);
}
/** The same time on another day. */
export function onDay(kind: KindName, cell: Cell | null | undefined, day: string): Cell {
  if (kind === "Day") return { Text: day };
  const time = cell && "Time" in cell ? timeText(cell.Time).slice(10) : "T00:00";
  const extra = cell && "Time" in cell ? cell.Time % 60_000 : 0;
  return { Time: new Date(day + time).getTime() + extra };
}
/** What a new row needs to be in this group. */
export const groupCells = (g: Group | null | undefined, c: ColumnInfo | undefined, value: Cell | null | undefined): Record<string, Cell> => {
  const cell = g && c && value && canRegroup(c) ? regrouped(c, g.by, undefined, undefined, value) : undefined;
  return g && cell ? { [g.column]: cell } : {};
};
/** Whether the row is seen in this group, as far as that can be told here. */
export const dayIn = (row: RowInfo, column: string): string | undefined => {
  const c = row.cells[column];
  return !c ? undefined : "Time" in c ? dayOfTime(c.Time) : idsIn(c)[0];
};
export { sameCell };
