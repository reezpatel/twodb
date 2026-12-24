/** What a change does to conversations that are on the screen already, before the server has answered. */
import type { Id } from "@twodb/app-kit/lib";
import type { ChangeThreads, LabelRow, ListThreads, ThreadInfo } from "../api/engage.ts";

export interface Patch {
  place?: "inbox" | "archive" | "spam" | "trash";
  read?: boolean;
  starred?: boolean;
  muted?: boolean;
  /** Null ends it. */
  snooze?: number | null;
  add?: Id<"LabelRow">[];
  remove?: Id<"LabelRow">[];
}

export function apply(t: ThreadInfo, p: Patch): ThreadInfo {
  const labels = [...t.labels.filter((l) => !p.remove?.includes(l)), ...(p.add ?? []).filter((l) => !t.labels.includes(l))];
  return {
    unread: p.read === undefined ? t.unread : !p.read,
    labels,
    thread: {
      ...t.thread,
      place: p.place ?? t.thread.place,
      starred: p.starred ?? t.thread.starred,
      muted: p.muted ?? t.thread.muted,
      snoozed_until: p.snooze === undefined ? t.thread.snoozed_until : p.snooze,
    },
  };
}

/** What brings a conversation back to how it is now. */
export function inverse(t: ThreadInfo, p: Patch): Patch {
  const out: Patch = {};
  if (p.place !== undefined) out.place = t.thread.place as Patch["place"];
  if (p.read !== undefined) out.read = !t.unread;
  if (p.starred !== undefined) out.starred = t.thread.starred;
  if (p.muted !== undefined) out.muted = t.thread.muted;
  if (p.snooze !== undefined) out.snooze = t.thread.snoozed_until;
  const [add, remove] = [p.remove?.filter((l) => t.labels.includes(l)), p.add?.filter((l) => !t.labels.includes(l))];
  if (add?.length) out.add = add;
  if (remove?.length) out.remove = remove;
  return out;
}

/** Whether a conversation still belongs to a list. */
export function fits(t: ThreadInfo, q: Pick<ListThreads, "view" | "label" | "unread_only">, now = Date.now()): boolean {
  const { place, starred, snoozed_until } = t.thread;
  const snoozed = (snoozed_until ?? 0) > now;
  if (q.label && !t.labels.includes(q.label)) return false;
  // Those that were just read stay until the list is read again, so nothing jumps away.
  switch (q.view) {
    case "inbox":
      return place === "inbox" && !snoozed;
    case "snoozed":
      return snoozed;
    case "starred":
      return starred;
    case "archive":
    case "spam":
    case "trash":
      return place === q.view;
    default:
      return place !== "spam" && place !== "trash";
  }
}

const MOST = 500;
/** The requests for a change, which may differ for each conversation. */
export function requests(changes: [ThreadInfo, Patch][]): ChangeThreads[] {
  const groups = new Map<string, { patch: Patch; ids: Id<"ThreadRow">[] }>();
  for (const [t, patch] of changes) {
    if (!Object.keys(patch).length) continue;
    const key = JSON.stringify(patch);
    const g = groups.get(key) ?? { patch, ids: [] };
    g.ids.push(t.thread.id);
    groups.set(key, g);
  }
  return [...groups.values()].flatMap(({ patch: p, ids }) => {
    const all: ChangeThreads[] = [];
    for (let i = 0; i < ids.length; i += MOST)
      all.push({
        ids: ids.slice(i, i + MOST),
        place: p.place ?? null,
        read: p.read ?? null,
        starred: p.starred ?? null,
        muted: p.muted ?? null,
        snooze: p.snooze === undefined ? null : p.snooze === null ? "Never" : { Until: { at: p.snooze } },
        add_labels: p.add ?? [],
        remove_labels: p.remove ?? [],
      });
    return all;
  });
}

/** Puts a new first page before what was loaded already. `null` if something could be missing in between. */
export function mergeFirst(fresh: ThreadInfo[], old: ThreadInfo[]): ThreadInfo[] | null {
  const last = fresh.at(-1);
  if (!last) return null;
  const ids = new Set(fresh.map((t) => t.thread.id));
  if (!old.some((t) => ids.has(t.thread.id))) return null;
  return [...fresh, ...old.filter((t) => !ids.has(t.thread.id) && t.thread.last_at < last.thread.last_at)];
}

/** Labels in order, with those inside others after them. */
export function tree(labels: LabelRow[]): { label: LabelRow; depth: number }[] {
  const out: { label: LabelRow; depth: number }[] = [];
  const add = (inside: string | null, depth: number) => {
    const here = labels.filter((l) => (labels.some((o) => o.id === l.inside) ? l.inside : null) === inside);
    for (const l of here.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
      if (out.some((o) => o.label.id === l.id)) continue;
      out.push({ label: l, depth });
      add(l.id, depth + 1);
    }
  };
  add(null, 0);
  // Two that are inside each other would otherwise be missing.
  for (const l of labels) if (!out.some((o) => o.label.id === l.id)) out.push({ label: l, depth: 0 });
  return out;
}
