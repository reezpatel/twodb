import type { SessionInfo } from "@twodb/agent-chat/api";
import { BrandIcon, Chip, Spinner, StateDot, type StateDotProps } from "@twodb/blocks";
import { CodeXml, Moon } from "lucide-react";
import { stateOf, type Placed, type State } from "../lib/order.ts";

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
/** Such as `3 hr. ago`. */
export function ago(ms: number) {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  if (Math.abs(minutes) < 48 * 60) return relative.format(Math.round(minutes / 60), "hour");
  return relative.format(Math.round(minutes / 1440), "day");
}
export const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
const short = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
/** Of a quota, by its unit. */
export const amount = (unit: string, n: number) => (unit === "usd" ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n) : unit === "percent" ? `${Math.round(n)}%` : `${short.format(n)}${unit === "tokens" || unit === "credits" ? ` ${unit}` : ""}`);
export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const states: Record<State, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger"; dot?: StateDotProps["state"] }> = {
  input: { label: "Needs input", tone: "info", dot: "input" },
  failed: { label: "Failed", tone: "danger", dot: "failed" },
  stopped: { label: "Stopped", tone: "danger", dot: "failed" },
  unseen: { label: "Done, not seen yet", tone: "success", dot: "done" },
  retrying: { label: "Retrying", tone: "warning", dot: "retrying" },
  working: { label: "Working", tone: "neutral" },
  sleeping: { label: "Sleeping", tone: "neutral" },
  new: { label: "New", tone: "neutral" },
  done: { label: "Done", tone: "neutral" },
};
export function StatusChip({ of, gone }: { of: SessionInfo; gone: boolean }) {
  const { label, tone } = gone ? ({ label: "Not reachable", tone: "neutral" } as const) : states[stateOf(of)];
  return (
    <Chip readOnly dot size="sm" tone={tone}>
      {label}
    </Chip>
  );
}
/** For lists. What is done and was looked at has no marker. */
export function markerOf(state: State | undefined) {
  if (!state) return null;
  const { label, dot } = states[state];
  return dot ? <StateDot state={dot} label={label} /> : state === "working" ? <Spinner label={label} className="size-3" /> : state === "sleeping" ? <Moon size={12} role="img" aria-label={label} /> : null;
}
export const markOf = (p: Placed) => markerOf(stateOf(p.session));

const AGENTS: Record<string, string> = { decode: "Decode", claude: "Claude Code", antigravity: "Antigravity" };
export const agentName = (id: string) => AGENTS[id] ?? id;
export function AgentIcon({ id }: { id: string }) {
  return id === "claude" || id === "antigravity" ? <BrandIcon brand={id} colored /> : <CodeXml size={16} />;
}
