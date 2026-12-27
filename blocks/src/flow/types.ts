import type { ReactNode } from "react";

export type StepCardState = "none" | "ready" | "running" | "waiting" | "done" | "failed" | "skipped" | "stopped";
export interface StepWay {
  /** `null` is the usual way. */
  id: string | null;
  /** Otherwise its id. */
  label?: string;
}
export interface StepProblem {
  text: string;
  /** Otherwise it is only a hint. */
  stops: boolean;
}
export interface StepCardContent {
  title: string;
  /** Such as the kind of the step. */
  subtitle?: string;
  icon?: ReactNode;
  state?: StepCardState;
  /** It gives data that somebody has pinned. */
  pinned?: boolean;
  problem?: StepProblem;
  /** How often it ran, or how many rounds a loop has. */
  rounds?: number;
  /** Without it there is one, the usual way. An empty list: nothing comes after it. */
  ways?: readonly StepWay[];
}
