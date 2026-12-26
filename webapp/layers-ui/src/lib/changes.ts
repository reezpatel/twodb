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
/** "Checkout: 3 new parts, 1 changed" */
export function said(c: ChangeInfo): string {
  const name = c.title || c.key;
  if (c.what === "Created") return `${name}: new diagram`;
  if (c.what === "Deleted") return `${name}: deleted`;
  const parts = [c.added && several(c.added, "new part"), c.changed && `${c.changed} changed`, c.removed && `${c.removed} removed`].filter(Boolean);
  return `${name}: ${parts.join(", ") || "title or text"}`;
}
/** For a message: "Claude Code changed 2 diagrams". */
export function summary(all: ChangeInfo[]): string {
  const who = all[0]!.agent || "An agent";
  const names = [...new Set(all.map((c) => c.title || c.key))];
  const what = all.every((c) => c.what === "Created") ? "drew" : all.every((c) => c.what === "Deleted") ? "deleted" : "changed";
  return `${who} ${what} ${names.length === 1 ? `\u201c${names[0]}\u201d` : `${names.length} diagrams`}`;
}
