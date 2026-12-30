import type { RunInfo, RunState, StepState } from "../api/kinetic.ts";

type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export const STATES: Record<RunState, { label: string; tone: Tone }> = {
  queued: { label: "In line", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  done: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  stopped: { label: "Stopped", tone: "neutral" },
};
export const STEP_STATES: Record<StepState, string> = { ready: "Not started", running: "Running", waiting: "Waiting", done: "Done", failed: "Failed", skipped: "Left out", stopped: "Stopped" };
export const isOver = (s: RunState) => s === "done" || s === "failed" || s === "stopped";

const BY: Record<string, string> = { call: "By hand", schedule: "By schedule", event: "By an event", webhook: "By a webhook", workflow: "By another workflow", test: "Test" };
export const startedBy = (r: RunInfo, nameOf: (user: string) => string) => (r.by === "call" && r.started_by ? `By ${nameOf(r.started_by)}` : (BY[r.by] ?? r.by));

/** `240 ms`, `3.2 s`, `4 min`, `2 h 5 min`, `3 d`. */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? Math.floor(s * 10) / 10 : Math.floor(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}
export function bytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`;
}
