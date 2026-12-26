import type { ColumnInfo, ShownColumn, ViewInfo, ViewKind } from "../api/folio.ts";
import { isDays, kindOf, titleOf, type KindName } from "./cells.ts";
import { compare } from "./order.ts";

export type ViewName = "Table" | "Board" | "Calendar" | "List" | "Gallery";
export const VIEWS: ViewName[] = ["Table", "Board", "Calendar", "List", "Gallery"];
export const viewKind = (k: ViewKind): ViewName => (typeof k === "string" ? k : (Object.keys(k)[0] as ViewName));
export const byPlace = (a: { place: string; id: string }, b: { place: string; id: string }) => compare(a.place, b.place) || compare(a.id, b.id);

const WIDTHS: Partial<Record<KindName, number>> = { Title: 280, Text: 220, Checkbox: 110, Number: 130, Day: 140, Link: 200, Time: 190, CreatedAt: 190, EditedAt: 190 };
export const usualWidth = (c: ColumnInfo) => WIDTHS[kindOf(c.settings)] ?? 170;
/** The columns that a view shows: the title first, and all of them if it does not say which. */
export function shownColumns(view: ViewInfo, columns: readonly ColumnInfo[]): { column: ColumnInfo; width: number; total?: string }[] {
  const title = titleOf(columns);
  const one = (c: ColumnInfo, s?: ShownColumn) => ({ column: c, width: s?.width || usualWidth(c), total: s?.total ?? undefined });
  if (!view.columns.length) return [title, ...columns.filter((c) => c !== title).toSorted(byPlace)].map((c) => one(c));
  const all = view.columns.flatMap((s) => ((c) => (c && c !== title ? [one(c, s)] : []))(columns.find((c) => c.id === s.column)));
  return [one(title, view.columns.find((s) => s.column === title.id)), ...all];
}
/** The same as they are saved. */
export const toShown = (all: readonly { column: ColumnInfo; width: number; total?: string }[]): ShownColumn[] => all.map((s) => ({ column: s.column.id, width: s.width, total: s.total ?? null }));

/** What a new view of this kind needs, or why there cannot be one yet. */
export function newKind(name: ViewName, columns: readonly ColumnInfo[]): { kind: ViewKind; group?: string } | { missing: string; column: "Choice" | "Day" } {
  if (name === "Board") {
    const by = ["Choice", "Choices", "People", "Checkbox"].flatMap((k) => columns.filter((c) => kindOf(c.settings) === k))[0];
    return by ? { kind: "Board", group: by.id } : { missing: "A board needs a property with choices.", column: "Choice" };
  }
  if (name === "Calendar") {
    const by = ["Day", "Time", "CreatedAt", "EditedAt"].flatMap((k) => columns.filter((c) => kindOf(c.settings) === k))[0];
    return by ? { kind: { Calendar: { from: by.id, to: null } } } : { missing: "A calendar needs a property with a day.", column: "Day" };
  }
  if (name === "Gallery") return { kind: { Gallery: { picture: columns.find((c) => kindOf(c.settings) === "Files")?.id ?? null } } };
  return { kind: name };
}
/** Whether what this view needs is still there. Otherwise a column was deleted or has another type. */
export function problemOf(view: ViewInfo, columns: readonly ColumnInfo[]): string | undefined {
  const kind = viewKind(view.kind);
  if (kind === "Board" && !view.group) return "Choose the property whose values become the columns of this board.";
  if (kind !== "Calendar") return;
  const from = columns.find((c) => c.id === (view.kind as { Calendar: { from: string } }).Calendar.from);
  return from && isDays(kindOf(from.settings)) ? undefined : "Choose the property with the day for this calendar.";
}
/** Name for something new that nobody has yet. */
export function freeName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  for (let i = 2; ; i++) if (!taken.includes(`${name} ${i}`)) return `${name} ${i}`;
}
