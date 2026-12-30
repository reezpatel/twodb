import type { StepCardState } from "../../src";

/** What the path says after its `?`. */
export interface Query {
  /** Another situation of the page, such as `loading`. */
  state: string | null;
  dialog: string | null;
  tab: string | null;
  /** The chosen step, or the page of a table. */
  item: string | null;
}
export interface ScreenProps extends Query {
  go: (change: Partial<Query>) => void;
}

export interface FieldDef {
  name: string;
  kind: "string" | "number" | "boolean" | "texts" | "enum" | "any";
  about: string;
  needed: boolean;
  options?: string[];
}
type Pairs = Record<string, string>;
export type Does =
  | { kind: "action"; action: string; input: Record<string, unknown> }
  | { kind: "http"; method: string; url: string; credential: string; query: Pairs; headers: Pairs; body: unknown }
  | { kind: "code"; code: string; input: Record<string, unknown>; secrets: Pairs; machine: string }
  | { kind: "command"; command: string; env: Pairs; secrets: Pairs; folder: string; machine: string }
  | { kind: "ask"; model: string; prompt: string; answer: FieldDef[] }
  | { kind: "agent"; model: string; prompt: string; instructions: string; actions: string[]; servers: string[]; skills: string[]; commands: boolean; answer: FieldDef[]; rounds: number }
  | { kind: "if"; test: string }
  | { kind: "switch"; cases: { name: string; test: string }[] }
  | { kind: "for_each"; list: string; at_once: number; result: string }
  | { kind: "merge"; how: "together" | "first" | "list" }
  | { kind: "wait"; until: "seconds" | "time" | "event"; value: string; event: string }
  | { kind: "approval"; text: string; tell: string[]; ends: boolean }
  | { kind: "workflow"; workflow: string; input: Record<string, unknown>; wait: boolean }
  | { kind: "set"; values: Record<string, unknown> }
  | { kind: "fail"; text: string };
export type Kind = Does["kind"];

export type On =
  | { kind: "call"; input: FieldDef[] }
  | { kind: "schedule"; every: "minutes" | "hour" | "day" | "week" | "month" | "own"; time: string; days: number[]; cron: string; says: string }
  | { kind: "event"; event: string; when: string }
  | { kind: "webhook"; signed: boolean };

export interface Step {
  id: string;
  name: string;
  x: number;
  y: number;
  /** The loop that it is in. */
  inside?: string;
  does: Does;
  if_failed?: "stop" | "go_on" | "other_way";
  tries?: number;
}
export interface Trigger {
  id: string;
  x: number;
  y: number;
  on: On;
}
export interface Line {
  from: string;
  way?: string | null;
  to: string;
}
export interface Note {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}
export interface Graph {
  triggers: Trigger[];
  steps: Step[];
  lines: Line[];
  notes: Note[];
}

export type RunState = "queued" | "running" | "waiting" | "done" | "failed" | "stopped";
/** All that is in it belongs to its space: whoever is in the space sees it. */
export interface Project {
  id: string;
  name: string;
  space: string;
}
export interface Folder {
  id: string;
  project: string;
  /** The folder that it is in. */
  parent?: string;
  name: string;
}
export interface Workflow {
  id: string;
  project: string;
  name: string;
  description: string;
  folder?: string;
  /** `paused`: the server switched it off. */
  is: "on" | "off" | "draft" | "paused";
  why?: string;
  version?: number;
  /** The draft differs from what is published. */
  changed?: boolean;
  runsAs?: string;
  last?: { state: RunState; when: string };
  next?: string;
}
export interface Run {
  id: string;
  workflow: string;
  state: RunState;
  by: string;
  when: string;
  took?: number;
  about?: string;
  version?: number;
}
/** What one step did in a run. In a loop there is one for each round. */
export interface Did {
  id: string;
  step: string;
  state: Exclude<StepCardState, "none">;
  way?: string;
  round?: string;
  rounds?: number;
  started?: number;
  ended?: number;
  error?: string;
  about?: string;
  tries?: number;
  input?: unknown;
  output?: unknown;
}
export interface Approval {
  id: string;
  name: string;
  run: string;
  text: string;
  asked: string;
  until?: string;
  answer?: { yes: boolean | null; by?: string; at: string; note?: string };
}
export interface Credential {
  id: string;
  name: string;
  kind: "bearer" | "basic" | "header" | "plain";
  hosts: string[];
  usedBy: string[];
  by: string;
  when: string;
}
export interface Problem {
  step?: string;
  field?: string;
  text: string;
  /** Otherwise it is only a hint. */
  stops: boolean;
}

