import type { Id } from "@twodb/app-kit/lib";
import type { Cell, ColumnInfo, ColumnKind } from "../api/folio.ts";

export type ColumnId = Id<"Column">;
/** The types that are built, by the name of their form. */
export type KindName = "Title" | "Text" | "Number" | "Checkbox" | "Day" | "Time" | "Choice" | "Choices" | "People" | "Link" | "Files" | "CreatedAt" | "CreatedBy" | "EditedAt" | "EditedBy" | "Relation" | "Rollup" | "Formula";
export const kindOf = (k: ColumnKind): KindName => (typeof k === "string" ? k : (Object.keys(k)[0] as KindName));
export const KIND_NAMES: Partial<Record<KindName, string>> = {
  Title: "Title", Text: "Text", Number: "Number", Checkbox: "Check box", Day: "Day", Time: "Day and time", Choice: "Choice", Choices: "Several choices", People: "People", Link: "Link", Files: "Files",
  Relation: "Relation", Rollup: "Rollup", Formula: "Formula", CreatedAt: "Created at", CreatedBy: "Created by", EditedAt: "Edited at", EditedBy: "Edited by",
};
/** What a new column can be. */
export const NEW_KINDS = ["Text", "Number", "Checkbox", "Day", "Time", "Choice", "Choices", "People", "Link", "Files", "Relation", "Rollup", "Formula", "CreatedAt", "CreatedBy", "EditedAt", "EditedBy"] as const satisfies KindName[];
/** Those that need no settings. */
export const plainKind = (name: Exclude<(typeof NEW_KINDS)[number], "Relation" | "Rollup" | "Formula">): ColumnKind => (name === "Number" ? { Number: { decimals: 0, unit: "" } } : name);
/** Nobody writes in it: the server fills it in. */
export const isMade = (name: KindName) => ["CreatedAt", "CreatedBy", "EditedAt", "EditedBy", "Rollup", "Formula"].includes(name);
export const isCalculated = (name: KindName) => name === "Rollup" || name === "Formula";
const GIVES: Record<string, KindName> = { text: "Text", number: "Number", checkbox: "Checkbox", day: "Day", time: "Time" };
/** The type whose values it has, and so its filters, groups, totals and order. A rollup or formula without a result stays what it is. */
export const likeOf = (c: ColumnInfo): KindName => ((kind) => (isCalculated(kind) ? (GIVES[c.gives ?? ""] ?? kind) : kind))(kindOf(c.settings));
export const isFixed = (c: ColumnInfo) => isMade(kindOf(c.settings));
/** Its cells only say why there is no result. */
export const isBroken = (c: ColumnInfo) => isCalculated(likeOf(c));
export const relationOf = (c: ColumnInfo | undefined) => (c && typeof c.settings === "object" && "Relation" in c.settings ? c.settings.Relation : undefined);
export const isDays = (name: KindName) => ["Day", "Time", "CreatedAt", "EditedAt"].includes(name);
export const hasPeople = (name: KindName) => ["People", "CreatedBy", "EditedBy"].includes(name);
export const hasChoices = (name: KindName) => name === "Choice" || name === "Choices";
export const isWords = (name: KindName) => ["Title", "Text", "Link"].includes(name);
export const canSort = (c: ColumnInfo) => !isBroken(c) && kindOf(c.settings) !== "Files";
export const canGroup = (c: ColumnInfo) => canSort(c) && kindOf(c.settings) !== "Relation";
export const titleOf = (columns: readonly ColumnInfo[]) => columns.find((c) => c.settings === "Title")!;

/** What is in a cell, whatever its form. */
export const textIn = (c: Cell | null | undefined): string => (c && "Text" in c ? c.Text : "");
export const idsIn = (c: Cell | null | undefined): string[] => (!c ? [] : "Many" in c ? c.Many : "Text" in c && c.Text ? [c.Text] : []);
/** Ids as this type wants them. */
export const cellOf = (kind: KindName, ids: readonly string[]): Cell | undefined => (!ids.length ? undefined : kind === "Choice" ? { Text: ids[0]! } : { Many: [...ids] });
function plain(c: Cell | null | undefined): string {
  if (!c) return "";
  if ("Many" in c) return c.Many.length ? "m" + [...new Set(c.Many)].sort().join() : "";
  if ("Text" in c) return c.Text ? "t" + c.Text : "";
  if ("Yes" in c) return c.Yes ? "y" : "";
  return JSON.stringify(c);
}
/** Not checked and empty are the same, and so is another order of people. */
export const sameCell = (a: Cell | null | undefined, b: Cell | null | undefined) => plain(a) === plain(b);

/** What is needed to show ids as names. */
export interface Names {
  person: (id: string) => string;
  people: readonly { id: string; name: string }[];
  file: (id: string) => string;
  /** The title of a linked row. */
  row: (id: string) => string;
}
const two = (n: number) => String(n).padStart(2, "0");
/** `2026-12-31T14:30`, as a field for it wants it, where this computer is. */
export function timeText(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const dayOfTime = (ms: number) => timeText(ms).slice(0, 10);
const dayShow = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const timeShow = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const showDay = (day: string) => (Number.isNaN(Date.parse(day)) ? day : dayShow.format(Date.parse(day)));
export const showTime = (ms: number) => timeShow.format(ms);
export function showNumber(n: number, k: ColumnKind): string {
  const { decimals = 0, unit = "" } = typeof k === "object" && "Number" in k ? k.Number : {};
  // More decimals than the column shows are not hidden, or the number would look like another one.
  const text = n.toLocaleString("en", { minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 6) });
  return unit ? `${text} ${unit}` : text;
}
/** A cell in words, for reading. */
export function show(column: ColumnInfo, cell: Cell | null | undefined, names: Names): string {
  if (!cell) return "";
  const kind = likeOf(column);
  if ("Problem" in cell) return cell.Problem;
  if ("Yes" in cell) return cell.Yes ? "Yes" : "No";
  if ("Number" in cell) return showNumber(cell.Number, column.settings);
  if ("Time" in cell) return showTime(cell.Time);
  if (kind === "Day" && "Text" in cell) return showDay(cell.Text);
  if (hasChoices(kind)) return column.choices.filter((c) => idsIn(cell).includes(c.id)).map((c) => c.name).join(", ");
  if (hasPeople(kind)) return idsIn(cell).map(names.person).join(", ");
  if (kind === "Files") return idsIn(cell).map(names.file).join(", ");
  if (kind === "Relation") return idsIn(cell).map(names.row).join(", ");
  return textIn(cell);
}
/** A cell as text that can be written or pasted again. */
export function asText(column: ColumnInfo, cell: Cell | null | undefined, names: Names): string {
  if (!cell) return likeOf(column) === "Checkbox" ? "No" : "";
  if ("Number" in cell) return String(cell.Number);
  if ("Time" in cell) return timeText(cell.Time).replace("T", " ");
  if ("Text" in cell && likeOf(column) === "Day") return cell.Text;
  return show(column, cell, names);
}

/** `1200.5`, `-3`, `1,200.50`, with the unit or without. Not `1,200`, as for many people that is a bit more than one. The same as the server reads. */
export function readNumber(text: string, unit = ""): number | undefined {
  let t = text.trim();
  if (unit && t.toLowerCase().endsWith(unit.toLowerCase())) t = t.slice(0, -unit.length).trim();
  else if (unit && t.toLowerCase().startsWith(unit.toLowerCase())) t = t.slice(unit.length).trim();
  if (!/^[+-]?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t)) return undefined;
  if (/^[+-]?\d{1,3},\d{3}$/.test(t)) return undefined;
  const n = Number(t.replaceAll(",", ""));
  return Number.isFinite(n) ? n : undefined;
}
export function isDay(d: string): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
}
export function readTime(text: string): number | undefined {
  const m = text.trim().match(/^(\d{4}-\d\d-\d\d)(?:[ T](\d\d):(\d\d))?$/);
  if (!m || !isDay(m[1]!) || Number(m[2] ?? 0) > 23 || Number(m[3] ?? 0) > 59) return undefined;
  const at = new Date(`${m[1]}T${m[2] ?? "00"}:${m[3] ?? "00"}`).getTime();
  return Number.isNaN(at) ? undefined : at;
}
/** `example.com` too. */
export function readLink(text: string): string | undefined {
  const t = text.trim();
  if (/\s/.test(t)) return undefined;
  if (/^https?:\/\/[^/]/i.test(t) || /^(mailto|tel):./i.test(t)) return URL.canParse(t) ? t : undefined;
  if (/^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(t)) return `mailto:${t}`;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]|$)/i.test(t) && URL.canParse(`https://${t}`) ? `https://${t}` : undefined;
}
export type Read = { cell?: Cell; /** Names of choices that do not exist yet. */ missing?: string[] } | { problem: string };
/** What somebody wrote or pasted, as a value of this column. */
export function read(column: ColumnInfo, text: string, names: Names): Read {
  const kind = kindOf(column.settings);
  const t = text.trim();
  if (isMade(kind)) return { problem: `“${column.name}” is filled in by itself.` };
  if (kind === "Relation") return t ? { problem: `The rows of “${column.name}” are chosen in the cell.` } : {};
  if (!t) return {};
  switch (kind) {
    case "Title": return { cell: { Text: t.replace(/\s*[\r\n]+\s*/g, " ") } };
    case "Text": return { cell: { Text: text } };
    case "Number": {
      const n = readNumber(t, (column.settings as { Number: { unit: string } }).Number.unit);
      return n === undefined ? { problem: "Write a number, such as 1200.5" } : { cell: { Number: n } };
    }
    case "Checkbox":
      return /^(yes|true|1|x|checked)$/i.test(t) ? { cell: { Yes: true } } : /^(no|false|0|not checked)$/i.test(t) ? {} : { problem: "Write yes or no" };
    case "Day": return isDay(t) ? { cell: { Text: t } } : { problem: "Write a day like 2026-12-31" };
    case "Time": {
      const at = readTime(t);
      return at === undefined ? { problem: "Write a time like 2026-12-31 14:30" } : { cell: { Time: at } };
    }
    case "Link": {
      const l = readLink(t);
      return l ? { cell: { Text: l } } : { problem: "Write an address, such as example.com" };
    }
    case "Choice": case "Choices": {
      const known = (n: string) => column.choices.find((c) => c.name === n) ?? column.choices.find((c) => c.name.toLowerCase() === n.toLowerCase());
      // One name may have a comma in it.
      const parts = kind === "Choice" || known(t) ? [t] : [...new Set(t.split(/[,\n]/).map((p) => p.trim()).filter(Boolean))];
      const missing = parts.filter((p) => !known(p));
      const cell = cellOf(kind, parts.flatMap((p) => known(p)?.id ?? []));
      return missing.length ? { cell, missing } : { cell };
    }
    case "People": {
      const parts = t.split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
      const ids = parts.map((p) => names.people.filter((m) => m.name.toLowerCase() === p.toLowerCase()));
      const wrong = ids.findIndex((i) => i.length !== 1);
      if (wrong >= 0) return { problem: ids[wrong]!.length ? `Several people are called “${parts[wrong]}”` : `Nobody here is called “${parts[wrong]}”` };
      return { cell: { Many: [...new Set(ids.map((i) => i[0]!.id))] } };
    }
    default: return { problem: "Files are added by opening the cell" };
  }
}

/** What can stand below a column. */
export const TOTALS: Record<string, string> = { count: "Rows", filled: "Filled", empty: "Empty", unique: "Different", sum: "Sum", average: "Average", smallest: "Smallest", largest: "Largest", percent_checked: "Percent checked" };
export function totalsFor(c: ColumnInfo): string[] {
  const kind = likeOf(c);
  if (isBroken(c)) return ["count"];
  return [
    "count", "filled", "empty",
    ...(kind === "Checkbox" || kind === "Files" ? [] : ["unique"]),
    ...(kind === "Number" ? ["sum", "average"] : []),
    ...(kind === "Number" || isDays(kind) ? ["smallest", "largest"] : []),
    ...(kind === "Checkbox" ? ["percent_checked"] : []),
  ];
}
/** What a rollup can make of a property of the linked rows. */
export const rollupsFor = (c: ColumnInfo): string[] => (isBroken(c) ? [] : ["all", ...totalsFor(c)]);
export const rollupName = (how: string, kind: KindName) => (how === "all" ? "All values" : how === "count" ? "Number of rows" : totalName(how, kind));
export const totalName = (how: string, kind: KindName) => (isDays(kind) && how === "smallest" ? "Earliest" : isDays(kind) && how === "largest" ? "Latest" : (TOTALS[how] ?? how));
export function showTotal(c: ColumnInfo, how: string, cell: Cell | undefined): string {
  if (!cell) return "–";
  if ("Problem" in cell) return cell.Problem;
  if ("Time" in cell) return showTime(cell.Time);
  if ("Text" in cell) return showDay(cell.Text);
  if (!("Number" in cell)) return "–";
  if (how === "percent_checked") return `${cell.Number.toLocaleString("en", { maximumFractionDigits: 1 })}%`;
  if (["count", "filled", "empty", "unique"].includes(how)) return cell.Number.toLocaleString("en");
  return how === "average" ? showNumber(Number(cell.Number.toFixed(Math.max(2, decimalsOf(c)))), c.settings) : showNumber(cell.Number, c.settings);
}
const decimalsOf = (c: ColumnInfo) => (typeof c.settings === "object" && "Number" in c.settings ? c.settings.Number.decimals : 0);
