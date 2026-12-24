/** Tickets on the screen: what a change will make of them, before the server has answered. */
import type { BoardSetup, StatusRow, TicketInfo, Values } from "../api/tacktick.ts";
import { isClosed } from "./words.ts";

/** Nothing changes. For methods that want all of it. */
export const NOTHING: Values = { add_labels: [], remove_labels: [], fields: [], clear: [] };
export const values = (v: Partial<Values>): Values => ({ ...NOTHING, ...v });

/** Where new and opened tickets go: the first status that means "to do", or else the first open one. */
export const firstStatus = (all: StatusRow[]) => all.find((s) => s.kind === "todo") ?? all.find((s) => !isClosed(s.kind));
export const doneStatus = (all: StatusRow[]) => all.find((s) => s.kind === "done") ?? all.find((s) => isClosed(s.kind));

/** The ticket after this change. Labels, status and so on are given by their ids. */
export function after(t: TicketInfo, v: Values, setup?: BoardSetup, more: { title?: string; archived?: boolean } = {}): TicketInfo {
  const cleared = (name: string) => v.clear.includes(name);
  const row = { ...t.ticket, ...more };
  const plain = { priority: "priority", points: "points", minutes: "minutes", size: "size", starts_on: "starts_on", due_on: "due_on", due_time: "due_time", repeats: "repeats", assignee: "assignee_id", ticket_type: "type_id", parent: "parent_id" } as const;
  for (const [name, column] of Object.entries(plain) as [keyof typeof plain, keyof typeof row][]) {
    const value = v[name];
    if (cleared(name)) Object.assign(row, { [column]: null });
    else if (value !== null && value !== undefined) Object.assign(row, { [column]: value });
  }
  if (cleared("due_on")) row.due_time = null;
  if (cleared("description")) row.description = "";
  if (typeof v.description === "string") row.description = v.description;
  if (v.repeats_from) row.repeats_from = v.repeats_from;
  const status = setup?.statuses.find((s) => s.id === v.status);
  if (status) row.status_id = status.id;
  const labels = cleared("labels") ? [] : t.labels.filter((l) => !v.remove_labels.includes(l));
  const fields = t.fields.filter((f) => !v.clear.includes(`fields.${f.field_id}`) && !v.fields.some((x) => x.field === f.field_id));
  return {
    ...t,
    ticket: row,
    status: status?.name ?? t.status,
    kind: status?.kind ?? t.kind,
    labels: [...labels, ...v.add_labels.filter((l) => !labels.includes(l))],
    fields: [...fields, ...v.fields.map((f) => ({ ticket_id: row.id, field_id: f.field, value: f.value }))],
  };
}

/** The list with the ticket at its new place: behind another one, or first. */
export function placed(list: TicketInfo[], t: TicketInfo, behind: string | null): TicketInfo[] {
  const rest = list.filter((x) => x.ticket.id !== t.ticket.id);
  const at = behind === null ? 0 : rest.findIndex((x) => x.ticket.id === behind) + 1;
  return [...rest.slice(0, at), t, ...rest.slice(at)];
}
/** For "up" and "down": which ticket it will be behind. `undefined` if it is at that end already. */
export function behindAfter(ids: string[], id: string, by: 1 | -1): string | null | undefined {
  const i = ids.indexOf(id);
  if (i < 0 || !ids[i + by]) return undefined;
  return by > 0 ? ids[i + 1]! : (ids[i - 2] ?? null);
}
/** At most 200 are changed at once. */
export function parts<T>(all: T[], most = 200): T[][] {
  return Array.from({ length: Math.ceil(all.length / most) }, (_, i) => all.slice(i * most, (i + 1) * most));
}
