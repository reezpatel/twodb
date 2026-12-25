import type { ContextUse, SessionInfo, Status } from "./api/worker.ts";

export const STATUS: Record<Status, string> = { new: "New", working: "Working", waiting: "Waits for an answer", sleeping: "Sleeping", done: "Done", failed: "Failed", stopped: "Stopped" };
/** For the dot in lists: what is done and was looked at is quiet. */
export function stateOf(s: Pick<SessionInfo, "status" | "last" | "seen">) {
  const unseen = s.last > s.seen;
  if (s.status === "done") return { state: unseen ? ("done" as const) : ("seen" as const), label: unseen ? "Done, not seen yet" : "Done" };
  return { state: s.status, label: STATUS[s.status] ?? s.status };
}
/** Such as `4 min` or `1 h 5 min`. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ""}`;
}
const short = (n: number) => (n < 1000 ? String(n) : n < 100_000 ? `${(n / 1000).toFixed(1)}k` : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`);
export const contextText = (c: ContextUse) => `${short(c.used)} of ${short(c.size)}${c.cost ? ` · $${c.cost.toFixed(2)}` : ""}`;
export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
/** Who answers the calls of a chat. */
export const reached = (host: { machine?: boolean }) => (host.machine === false ? "The server" : "The worker");
