/** What happened to a ticket, as a sentence. */
import type { ActivityRow, FieldChange } from "../api/tacktick.ts";
import { showRepeat } from "./repeat.ts";
import { PRIORITY_NAMES, showMinutes } from "./words.ts";

export interface Naming {
  person: (id: string) => string;
  day: (d: string) => string;
}
const NAMES: Record<string, string> = { title: "title", status: "status", ticket_type: "type", parent: "main ticket", assignee: "assignee", priority: "priority", points: "points", minutes: "time", size: "size", starts_on: "start", due_on: "due day", due_time: "time of day", repeats: "repeating", repeats_from: "day it repeats from", name: "number", board: "board" };
/** Several of them; the change has the name of one. */
const MANY: Record<string, [string, string]> = {
  label: ["added the label", "removed the label"],
  file: ["added the file", "removed the file"],
  url: ["added the link", "removed the link"],
  item: ["added to the checklist", "removed from the checklist"],
  item_done: ["ticked", "unticked"],
  blocks: ["marked it as blocking", "marked it as no longer blocking"],
  relates: ["related it to", "no longer relates it to"],
  duplicates: ["marked it as a duplicate of", "marked it as no duplicate of"],
};

function one(c: FieldChange, n: Naming): string {
  const show = (v: string) => {
    if (c.field === "assignee") return n.person(v);
    if (c.field === "starts_on" || c.field === "due_on") return n.day(v);
    if (c.field === "priority") return PRIORITY_NAMES[v] ?? v;
    if (c.field === "minutes") return showMinutes(Number(v));
    if (c.field === "size") return v.toUpperCase();
    if (c.field === "repeats") return showRepeat(v, n.day);
    return v;
  };
  const many = MANY[c.field];
  if (many) {
    if (c.old && c.new) return `renamed “${c.old}” to “${c.new}”`;
    return `${c.new ? many[0] : many[1]} “${c.new ?? c.old}”`;
  }
  if (c.field === "description") return c.new ? (c.old ? "changed the description" : "added a description") : "removed the description";
  if (c.field === "archived") return c.new ? "archived it" : "took it out of the archive";
  const name = NAMES[c.field] ?? c.field.replace(/^fields\./, "");
  if (c.new && c.old) return `changed the ${name} from ${show(c.old)} to ${show(c.new)}`;
  return c.new ? `set the ${name} to ${show(c.new)}` : `removed the ${name}${c.old ? ` ${show(c.old)}` : ""}`;
}
/** Without the person, such as `changed the status from Todo to Done`. */
export function describe(a: Pick<ActivityRow, "action" | "changes">, n: Naming): string {
  if (a.action === "created") return "created this ticket";
  if (a.action === "deleted") return "deleted this ticket";
  if (a.action === "commented") return "commented";
  const all = a.changes.map((c) => one(c, n));
  if (!all.length) return a.action === "moved" ? "moved it to another board" : "changed something";
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
/** The text of a description before it was changed, for what two people wrote at the same time. */
export const oldDescription = (a: Pick<ActivityRow, "changes">) => a.changes.find((c) => c.field === "description" && c.old && c.old !== c.new)?.old ?? undefined;
