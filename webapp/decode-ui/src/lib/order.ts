import type { SessionInfo, Status, Tag } from "@twodb/agent-chat/api";

/** A session and the worker on which it is. */
export interface Placed {
  worker: string;
  session: SessionInfo;
  /** The worker cannot be reached: this is what was seen last. */
  gone: boolean;
}
export const isUnseen = (s: Pick<SessionInfo, "status" | "last" | "seen">) => (s.status === "done" || s.status === "failed") && s.last > s.seen;

/** One for each folder that is used. The same name on another machine is another one. The one used last comes first. */
export function directories(all: readonly Placed[]): { id: string; worker: string; folder: string; sessions: Placed[] }[] {
  const by = new Map<string, { id: string; worker: string; folder: string; sessions: Placed[] }>();
  // Sub-agents are not in the list; they are below their parent.
  for (const p of all.filter((p) => !p.session.parent && !p.session.archived).sort((a, b) => b.session.used - a.session.used)) {
    const id = `${p.worker} ${p.session.folder}`;
    const old = by.get(id);
    if (old) old.sessions.push(p);
    else by.set(id, { id, worker: p.worker, folder: p.session.folder, sessions: [p] });
  }
  return [...by.values()].map((d) => ({ ...d, sessions: d.sessions.sort((a, b) => rank(a.session) - rank(b.session)) }));
}
/** The place in a folder. One without a tag comes first, as nobody has looked after it yet. With the same tag, the one used last comes first. */
const RANKS: Record<Tag, number> = { attention: 1, progress: 2, review: 3, hold: 4, done: 5 };
const rank = (s: SessionInfo) => (s.tag && RANKS[s.tag]) || 0;
/** The most urgent first, for a folder that is closed. */
const STATES = ["input", "failed", "stopped", "unseen", "retrying", "working", "sleeping", "new", "done"] as const;
export type State = (typeof STATES)[number];
export function stateOf(s: Pick<SessionInfo, "status" | "last" | "seen" | "retrying">): State {
  if (s.status === "waiting") return "input";
  if (s.status === "working" && s.retrying) return "retrying";
  return s.status === "done" && isUnseen(s) ? "unseen" : s.status;
}
export const mostUrgent = (all: readonly Placed[]): State | undefined => all.map((p) => stateOf(p.session)).sort((a, b) => STATES.indexOf(a) - STATES.indexOf(b))[0];

/** What needs the user: the number beside the icon. */
export const needsUser = (all: readonly Placed[]) => waitingForUser(all).length;
/** Questions first. */
export const waitingForUser = (all: readonly Placed[]) =>
  all
    .filter((p) => !p.session.parent && !p.session.archived && (p.session.status === "waiting" || isUnseen(p.session)))
    .sort((a, b) => Number(b.session.status === "waiting") - Number(a.session.status === "waiting") || b.session.used - a.session.used);

const TOLD: Partial<Record<Status, string>> = { waiting: "Has a question", done: "Is done", failed: "Failed" };
/** What to tell the user about a change, if anything. */
export function noticeOf(now: SessionInfo, before: Pick<SessionInfo, "status" | "last"> | undefined): { title: string; text: string } | undefined {
  const what = TOLD[now.status];
  if (!what || now.parent || now.archived || now.last <= now.seen) return;
  // The same state again counts only if something happened in between.
  if (before?.status === now.status && before.last === now.last) return;
  // Seen by somebody on another device, or only another title.
  if (before?.status === now.status && now.status !== "waiting") return;
  return { title: now.title || "Session", text: now.about ? `${what}: ${now.about}` : what };
}
/** The last part of a path. */
export const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
/** `~` instead of the home folder. */
export const shortPath = (path: string, home: string | undefined) => (home && (path === home || path.startsWith(home + "/")) ? "~" + path.slice(home.length) : path);
