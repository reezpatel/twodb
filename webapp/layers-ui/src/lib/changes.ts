import type { ChangeInfo } from "../api/layers.ts";

/** What one request of an agent changed. */
export interface Group {
  id: string;
  /** Any of them undoes all, with `whole`. */
  changes: ChangeInfo[];
  by: ChangeInfo["by"];
  agent: string;
  at: number;
  label: string;
  undone: boolean;
  /** What can be done with it now. */
  can: "undo" | "redo" | undefined;
}

/** The newest first, as the server gives them. */
export function groups(all: ChangeInfo[]): Group[] {
  const out = new Map<string, ChangeInfo[]>();
  for (const c of all) {
    // Undone ones are apart: only the others of a request are undone together.
    const id = c.request ? `${c.request} ${c.by} ${c.undone}` : c.id;
    out.set(id, [...(out.get(id) ?? []), c]);
  }
  return [...out].map(([id, changes]) => {
    const first = changes[0]!;
    // Every diagram must be free, or the server refuses all.
    const free = [...new Set(changes.map((c) => c.key))].every((k) => changes.some((c) => c.key === k && c.next));
    return { id, changes, by: first.by, agent: first.agent, at: first.at, label: changes.findLast((c) => c.label)?.label ?? "", undone: first.undone, can: free ? (first.undone ? "redo" : "undo") : undefined };
  });
}

const several = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "3 new parts, 1 changed". Empty for a new or deleted diagram. */
export function counted(c: ChangeInfo): string {
  if (c.what !== "Changed") return "";
  return [c.added && several(c.added, "new part"), c.changed && `${c.changed} changed`, c.removed && `${c.removed} removed`].filter(Boolean).join(", ") || "title or text";
}
/** "Checkout: 3 new parts, 1 changed" */
export function said(c: ChangeInfo): string {
  const name = c.title || c.key;
  if (c.what === "Created") return `${name}: new diagram`;
  if (c.what === "Deleted") return `${name}: deleted`;
  return `${name}: ${counted(c)}`;
}
/** What was done, to read on after who did it: "changed 2 diagrams". */
export function verb(all: ChangeInfo[]): string {
  const names = [...new Set(all.map((c) => c.title || c.key))];
  const what = all.every((c) => c.what === "Created") ? "drew" : all.every((c) => c.what === "Deleted") ? "deleted" : "changed";
  return `${what} ${names.length === 1 ? `\u201c${names[0]}\u201d` : `${names.length} diagrams`}`;
}
/** For a message: "Claude Code changed 2 diagrams". */
export const summary = (all: ChangeInfo[]) => `${all[0]!.agent || "An agent"} ${verb(all)}`;
/** Under which heading of the list it stands. Times are in milliseconds. */
export function day(at: number, now: number): "Today" | "Yesterday" | "Earlier" {
  const start = new Date(now).setHours(0, 0, 0, 0);
  return at >= start ? "Today" : at >= new Date(start - 1).setHours(0, 0, 0, 0) ? "Yesterday" : "Earlier";
}
