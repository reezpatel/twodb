import { CodeXml, Moon } from "lucide-react";
import type { ReactNode } from "react";
import { BrandIcon, Chip, Spinner, StateDot, type StateDotProps } from "../../src";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { models, workers } from "./mock";
import type { Session } from "./types";

const short = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
export const count = (n: number) => short.format(n);
export const usd = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n);
export const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
/** Such as `3 hr. ago`. */
export function ago(ms: number) {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  if (Math.abs(minutes) < 48 * 60) return relative.format(Math.round(minutes / 60), "hour");
  return relative.format(Math.round(minutes / 1440), "day");
}

export const workerOf = (s: Session) => workers.find((w) => w.id === s.worker)!;
export const agentOf = (s: Session) => workers.flatMap((w) => w.agents).find((a) => a.id === s.agent)!;
export const isGone = (s: Session) => workerOf(s).link === "lost";

type State = "input" | "retrying" | "unseen" | "failed" | "stopped" | "working" | "sleeping" | "new" | "done";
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
/** The most urgent first, for a folder that is closed. */
const urgent = Object.keys(states) as State[];
const stateOf = (s: Session): State => (s.status === "waiting" ? "input" : s.status === "working" && s.retrying ? "retrying" : s.status === "done" && s.unseen ? "unseen" : s.status);

export function StatusChip({ of }: { of: Session }) {
  const { label, tone } = isGone(of) ? ({ label: "Not reachable", tone: "neutral" } as const) : states[stateOf(of)];
  return (
    <Chip readOnly dot size="sm" tone={tone}>
      {label}
    </Chip>
  );
}
/** For lists: the most urgent of these sessions. What is done and was looked at has no marker. */
export function markerOf(...all: Session[]): ReactNode {
  const state = all.map(stateOf).sort((a, b) => urgent.indexOf(a) - urgent.indexOf(b))[0];
  if (!state) return null;
  const { label, dot } = states[state];
  return dot ? <StateDot state={dot} label={label} /> : state === "working" ? <Spinner label={label} className="size-3" /> : state === "sleeping" ? <Moon size={12} role="img" aria-label={label} /> : null;
}
export function AgentIcon({ id }: { id: string }) {
  return id === "claude" || id === "antigravity" ? <BrandIcon brand={id} colored /> : <CodeXml className="size-4" />;
}

const brands = { claude: "claude", codex: "codex", ollama: "ollama" } as const;
/** Each provider with its logo. */
export const modelGroups = models.map((g) => ({ ...g, icon: g.id in brands ? <BrandIcon brand={brands[g.id as keyof typeof brands]} colored /> : undefined }));

/** For the button of a dialog. */
export function useMockSave(onClose: () => void, text = "This is a mock, nothing was changed.") {
  const toast = useToast();
  return useMockCall(() => {
    toast(text);
    onClose();
  });
}
