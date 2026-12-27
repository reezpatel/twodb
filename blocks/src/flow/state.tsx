import { Ban, Check, CircleDashed, Clock, Loader2, SkipForward, X } from "lucide-react";
import { cn } from "../utils";
import type { StepCardState } from "./types";

export const STATES = {
  none: { word: "", Sign: null, tone: "" },
  ready: { word: "Ready", Sign: CircleDashed, tone: "text-ink-muted" },
  running: { word: "Running", Sign: Loader2, tone: "text-ion-deep" },
  waiting: { word: "Waiting", Sign: Clock, tone: "text-warning" },
  done: { word: "Done", Sign: Check, tone: "text-success" },
  failed: { word: "Failed", Sign: X, tone: "text-destructive" },
  skipped: { word: "Skipped", Sign: SkipForward, tone: "text-ink-muted" },
  stopped: { word: "Stopped", Sign: Ban, tone: "text-ink-muted" },
} as const satisfies Record<StepCardState, unknown>;

/** How a step is doing. Nothing for `none`. */
export function StepStateIcon({ state }: { state: StepCardState }) {
  const { word, Sign, tone } = STATES[state];
  if (!Sign) return null;
  return (
    <span role="img" aria-label={word} title={word} data-slot="step-state" className={cn("inline-flex shrink-0", tone)}>
      <Sign aria-hidden className={cn("size-4", state === "running" && "motion-safe:animate-spin")} strokeWidth={2.25} />
    </span>
  );
}
