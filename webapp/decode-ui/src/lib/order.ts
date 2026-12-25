import type { SessionInfo, Status } from "@twodb/agent-chat/api";

/** A session and the worker on which it is. */
export interface Placed {
  worker: string;
  session: SessionInfo;
  /** The worker cannot be reached: this is what was seen last. */
  gone: boolean;
}
export const isUnseen = (s: Pick<SessionInfo, "status" | "last" | "seen">) => (s.status === "done" || s.status === "failed") && s.last > s.seen;

export type Section = "waiting" | "working" | "unseen" | "rest";
export const SECTIONS: Record<Section, string> = { waiting: "Waiting for you", working: "Working", unseen: "Not seen yet", rest: "Earlier" };
export function sectionOf(p: Placed): Section {
  const { status } = p.session;
  if (status === "waiting") return "waiting";
  if (status === "working" || status === "sleeping") return "working";
  return isUnseen(p.session) ? "unseen" : "rest";
}
/** Sub-agents are not in the list; they are below their parent. */
export function inSections(all: readonly Placed[]): { section: Section; sessions: Placed[] }[] {
  const by: Record<Section, Placed[]> = { waiting: [], working: [], unseen: [], rest: [] };
  for (const p of all) if (!p.session.parent && !p.session.archived) by[sectionOf(p)].push(p);
  return (Object.keys(SECTIONS) as Section[]).flatMap((section) => (by[section].length ? [{ section, sessions: by[section].sort((a, b) => b.session.used - a.session.used) }] : []));
}
/** What needs the user: the number beside the icon. */
export const needsUser = (all: readonly Placed[]) => all.filter((p) => !p.session.parent && ["waiting", "unseen"].includes(sectionOf(p))).length;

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
