import { Ban, Check, CircleDashed, Clock, Loader2, SkipForward, X } from "lucide-react";
import { cn } from "../utils";
import type { StepCardState } from "./types";

export const STATES = {
  none: { word: "", Sign: null, tone: "" },
  ready: { word: "Ready", Sign: CircleDashed, tone: "typ-hint" },
  running: { word: "Running", Sign: Loader2, tone: "typ-info" },
  waiting: { word: "Waiting", Sign: Clock, tone: "typ-warning" },
  done: { word: "Done", Sign: Check, tone: "typ-success" },
  failed: { word: "Failed", Sign: X, tone: "typ-danger" },
  skipped: { word: "Skipped", Sign: SkipForward, tone: "typ-hint" },
  stopped: { word: "Stopped", Sign: Ban, tone: "typ-hint" },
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
