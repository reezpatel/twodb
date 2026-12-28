import type { ContextUse, PlanStep, SessionInfo, Status } from "./api/worker.ts";
import type { PlanTask } from "@twodb/blocks";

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
const count = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const short = (n: number) => count.format(n);
/** What is beside the meter, or instead of it if the size of the model is not known. */
export const contextText = (c: ContextUse) => [c.size ? "" : short(c.used), c.cost ? `$${c.cost.toFixed(2)}` : ""].filter(Boolean).join(" · ");
/** For the plan of blocks. Its steps have no ids, so a step is known by its text, also when others come before it. */
export function tasksOf(steps: readonly PlanStep[]): PlanTask[] {
  const seen = new Map<string, number>();
  return steps.map(({ text, state }) => {
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    return { id: `${n} ${text}`, content: text, status: state === "completed" || state === "in_progress" ? state : "pending" };
  });
}
export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
/** Who answers the calls of a chat. */
export const reached = (host: { machine?: boolean }) => (host.machine === false ? "The server" : "The worker");
