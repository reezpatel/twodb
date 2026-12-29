/** As in `contracts/worker-api` and `contracts/decode-api`, but only what the screens need. */
type Status = "new" | "working" | "waiting" | "sleeping" | "done" | "failed" | "stopped";
/** Given by the user, to keep order. It says nothing about what the agent does. */
export type Tag = "progress" | "review" | "hold" | "done" | "attention";
export interface Session {
  id: string;
  title: string;
  agent: string;
  worker: string;
  folder: string;
  status: Status;
  /** What it does, asks or waits for. */
  about?: string;
  /** It works, but the model did not answer and is asked again. */
  retrying?: boolean;
  /** Finished, and nobody has looked at it. */
  unseen?: boolean;
  /** The one that has started it. */
  parent?: string;
  tag?: Tag;
  archived?: boolean;
  used: number;
  /** Changed lines in its folder. */
  changed?: { added: number; removed: number };
  queue?: string[];
  model: string;
  effort?: string;
  context?: { used: number; size: number; cost: number; input: number; output: number };
}
export interface Agent {
  id: string;
  name: string;
  version?: string;
  problem?: string;
}
export interface Worker {
  id: string;
  name: string;
  system: string;
  version: string;
  link: "open" | "lost";
  /** Whether programs can be run on it. */
  commands: boolean;
  /** Who is signed in there. */
  home?: string;
  seen: number;
  agents: Agent[];
}
export interface Folder {
  id: string;
  name: string;
  path: string;
  worker: string;
  space: string;
  /** Names of what only counts in it. */
  only?: { skills?: string[]; servers?: string[]; subagents?: string[] };
}
export type Line = { kind: "same" | "added" | "removed" | "gap"; text: string; before?: number; after?: number };
type StepKind = "read" | "edit" | "search" | "execute" | "agent" | "fetch";
/** One entry of a conversation. */
export type Entry =
  | { type: "user"; text: string; from?: string }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "step"; kind: StepKind; title: string; state: "running" | "done" | "failed"; command?: string; output?: string; diff?: { name: string; lines: Line[] }; child?: string; steps?: { kind: StepKind; title: string; output: string }[] }
  /** The agent has made its plan or changed it. */
  | { type: "plan"; done: number; of: number }
  | { type: "note"; text: string; tone?: "warning" | "danger"; link?: string };
export interface ChangedFile {
  path: string;
  state: "new" | "changed" | "deleted" | "moved" | "conflict";
  from?: string;
  added: number;
  removed: number;
  lines: Line[];
}
export interface Run {
  id: string;
  title: string;
  terminal: boolean;
  state: "running" | "ended" | "failed";
  started: number;
  output: string;
}
/** Something that all members of the workspace share. */
export interface Shared {
  id: string;
  name: string;
  about: string;
  text: string;
  enabled: boolean;
  by: string;
  at: number;
}
