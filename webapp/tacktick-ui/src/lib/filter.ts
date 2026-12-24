/** What a list shows. The address of the page keeps it, so it can be sent to others and stays after loading again. */
import { addDays, startOfWeek, type Day } from "@twodb/app-kit/lib";
import type { BoardSetup, Filter, TicketInfo } from "../api/tacktick.ts";
import { isClosed, KINDS, PRIORITIES, SIZES } from "./words.ts";

/** Those with several values. */
export const MANY = ["status", "assignee", "priority", "label", "type", "size"] as const;
export type Many = (typeof MANY)[number];
export interface View extends Record<Many, string[]> {
  text: string;
  /** overdue, today, week */
  due: string;
  /** Also those that are done or cancelled. */
  closed: boolean;
  archived: boolean;
  sort: string;
  group: string;
}
export const SORTS: Record<string, string> = { place: "Own order", due: "Due day", priority: "Priority", size: "Size", created: "Newest", edited: "Last changed" };
export const GROUPS: Record<string, string> = { none: "Nothing", status: "Status", assignee: "Assignee", priority: "Priority", size: "Size" };
export const DUES: Record<string, string> = { overdue: "Overdue", today: "Today", week: "This week" };

export const OPEN = KINDS.filter((k) => !isClosed(k));

/** Only what this board has: a label that was deleted would otherwise be an error. */
export function readView(q: URLSearchParams, setup?: BoardSetup): View {
  const some = (name: Many, possible?: string[]) => (q.get(name) ?? "").split(",").filter((v) => v && (!possible || possible.includes(v)));
  const one = (name: string, all: Record<string, string>, usual: string) => (q.get(name) && Object.hasOwn(all, q.get(name)!) ? q.get(name)! : usual);
  return {
    status: some("status", setup?.statuses.map((s) => s.id)),
    assignee: some("assignee"),
    priority: some("priority", [...PRIORITIES, "none"]),
    label: some("label", setup?.labels.map((l) => l.id)),
    type: some("type", setup?.types.map((t) => t.id)),
    size: some("size", [...SIZES, "none"]),
    text: q.get("text") ?? "",
    due: one("due", DUES, ""),
    closed: q.get("closed") === "yes",
    archived: q.get("archived") === "yes",
    sort: one("sort", SORTS, "place"),
    group: one("group", GROUPS, setup?.board.mode === "todo" ? "none" : "status"),
  };
}
/** The address after a change. What is as usual is left out. */
export function writeView(q: URLSearchParams, change: Partial<Record<keyof View, string | string[] | boolean>>, setup?: BoardSetup): URLSearchParams {
  const next = new URLSearchParams(q);
  const usual = readView(new URLSearchParams(), setup);
  for (const [name, value] of Object.entries(change)) {
    const text = Array.isArray(value) ? value.join(",") : value === true ? "yes" : value === false ? "" : value;
    if (!text || text === usual[name as keyof View]) next.delete(name);
    else next.set(name, text);
  }
  return next;
}
/** How many filters are set, without the order and groups. */
export const filtersIn = (v: View) => MANY.filter((m) => v[m].length).length + [v.text, v.due, v.archived].filter(Boolean).length;

/** For the server. `all` also gives closed ones, for columns. */
export function toFilter(v: View, today: Day, weekStarts: number, all = false): Filter {
  const week = startOfWeek(today, weekStarts);
  const [first, last] = { overdue: [null, addDays(today, -1)], today: [today, today], week: [week, addDays(week, 6)] }[v.due] ?? [null, null];
  return {
    text: v.text || null, status: v.status, assignee: v.assignee, priority: v.priority, sizes: v.size, types: v.type, labels: v.label, parent: null, archived: v.archived, due_first: first, due_last: last,
    kinds: v.status.length || all || v.closed || v.archived ? (v.due === "overdue" ? OPEN : []) : OPEN,
  };
}
/** The same for tickets that are here already, as those of a calendar. */
export function fits(t: TicketInfo, f: Filter): boolean {
  const row = t.ticket;
  const oneOf = (wanted: string[], value: string | null) => !wanted.length || wanted.includes(value ?? "none");
  const words = (f.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${t.name ?? ""} ${row.title} ${row.description}`.toLowerCase();
  return (
    oneOf(f.status, row.status_id) && oneOf(f.kinds, t.kind) && oneOf(f.assignee, row.assignee_id) && oneOf(f.priority, row.priority) && oneOf(f.sizes, row.size) && oneOf(f.types, row.type_id) &&
    (!f.labels.length || t.labels.some((l) => f.labels.includes(l))) && (!f.due_first || (row.due_on ?? "") >= f.due_first) && (!f.due_last || (!!row.due_on && row.due_on <= f.due_last)) &&
    row.archived === f.archived && words.every((w) => text.includes(w))
  );
}

export interface Group {
  id: string;
  filter: Filter;
}
/** One list for each group, so each is complete and in order, however many there are. */
export function groupsOf(group: string, filter: Filter, setup: BoardSetup | undefined, people: string[]): Group[] {
  const each = (field: "status" | "assignee" | "priority" | "sizes", all: string[]): Group[] => all.filter((id) => !filter[field].length || filter[field].includes(id)).map((id) => ({ id, filter: { ...filter, [field]: [id] } }));
  if (group === "status" && setup) return each("status", setup.statuses.filter((s) => !filter.kinds.length || filter.kinds.includes(s.kind)).map((s) => s.id));
  if (group === "assignee") return each("assignee", [...people, "none"]);
  if (group === "priority") return each("priority", [...PRIORITIES].reverse().concat("none"));
  if (group === "size") return each("sizes", [...SIZES, "none"]);
  return [{ id: "all", filter }];
}
