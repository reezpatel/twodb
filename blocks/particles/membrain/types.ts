import type { StepKind } from "../../src";

export type AgentStatus = "working" | "sleeping" | "done" | "failed" | "stopped" | "new" | "waiting";
export type Effort = "off" | "low" | "medium" | "high" | "max";
export type ReferenceKind = "person" | "niri" | "surface";

export interface Reference {
  id: string;
  kind: ReferenceKind;
  name: string;
}

export interface Quote {
  id: string;
  nora: boolean;
  text: string;
}

export interface ImageAttachment {
  id: string;
  name: string;
  src: string;
  size: number;
  progress?: number;
  error?: string;
}

export type ButtonDoes =
  | { kind: "reply"; text: string }
  | { kind: "open"; address: string }
  | { kind: "open_niri"; niri: string }
  | { kind: "open_surface"; surface: string }
  | { kind: "call"; tool: string };

export type PressState = "ready" | "working" | "done" | "failed" | "off";

export interface MessageButton {
  text: string;
  does: ButtonDoes;
  state: PressState;
  error?: string;
}

export interface QuestionOption {
  value: string;
  name: string;
}

export interface QuestionField {
  id: string;
  kind: "choice" | "yes_no" | "text";
  text: string;
  multiple?: boolean;
  own?: boolean;
  options: QuestionOption[];
}

export interface QuestionCard {
  id: string;
  text: string;
  fields: QuestionField[];
}

export interface AnswerEntry {
  field: string;
  chosen: string[];
  own: string;
}

export type MessageState = "sending" | "waiting" | "taken" | "failed" | "refused";

export interface NoraMessage {
  id: string;
  number: number;
  nora: boolean;
  day: string;
  time: string;
  fullTime: string;
  text: string;
  state: MessageState;
  why?: string;
  names?: Reference[];
  quote?: Quote;
  after?: Reference;
  images?: ImageAttachment[];
  buttons?: MessageButton[];
  question?: QuestionCard;
  answers?: AnswerEntry[];
  steps?: string;
}

export interface TurnSummary {
  id: string;
  model: string;
  duration: string;
  rounds: number;
  calls: number;
  input: number;
  cached: number;
  output: number;
  working?: boolean;
  about?: string;
  entries: LogEntry[];
}

export type LogEntry =
  | { type: "user"; text: string; from?: string }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | {
      type: "tool";
      kind: StepKind;
      title: string;
      state: "pending" | "running" | "done" | "failed";
      meta?: string;
      command?: string;
      output?: string;
      diff?: {
        name: string;
        lines: { kind: "same" | "added" | "removed" | "gap"; text: string; before?: number; after?: number }[];
      };
    }
  | { type: "plan"; steps: { text: string; state: "pending" | "in_progress" | "completed" }[] }
  | { type: "note"; text: string; tone?: "normal" | "warning" | "danger" };

export interface QueuedMessage {
  id: string;
  text: string;
}

export interface Niri {
  id: string;
  name: string;
  task: string;
  about?: string;
  result?: string;
  status: AgentStatus;
  archived?: boolean;
  unread?: boolean;
  reply: boolean;
  used: string;
  began: string;
  template: string | null;
  model: string;
  effort: Effort | null;
  spaces: string[];
  tools: string[];
  machine: string | null;
  folder: string;
  input: number;
  output: number;
  instructions: string;
  surfaces: Reference[];
  queue?: QueuedMessage[];
  question?: QuestionCard;
  log: LogEntry[];
}

export type SurfaceId = "sprint-triage" | "daily-brief" | "vendor-spend" | "inbox-triage";

export interface Surface {
  id: SurfaceId;
  title: string;
  summary: string;
  niri: Reference | null;
  pinned: boolean;
  archived: boolean;
  changed: string;
  revision: number;
  highlights: { label: string; value: string }[];
}

export interface Machine {
  id: string;
  name: string;
  mine: boolean;
  owner: string;
  system: string;
  online: boolean;
  commands: boolean;
}

export interface SavedPrompt {
  id: string;
  name: string;
  description: string;
  text: string;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  text: string;
}

export interface McpServer {
  id: string;
  name: string;
  address: string;
  tools: number;
  connected: boolean;
  missingSecret?: string;
}

export interface NiriTemplate {
  id: string;
  name: string;
  description: string;
  instructions: string;
  model: string;
  effort: Effort | null;
  rounds: number | null;
  minutes: number | null;
  commands: boolean;
  tools: string[];
  enabled: boolean;
}

export interface PluginTool {
  pluginId: string;
  pluginName: string;
  name: string;
  about: string;
  reads: boolean;
}

export interface UsageDay {
  day: string;
  noraInput: number;
  noraOutput: number;
  niriInput: number;
  niriOutput: number;
  cached: number;
  requests: number;
}

export interface ModelUsage {
  model: string;
  input: number;
  output: number;
  requests: number;
}

export interface ToolCallAudit {
  id: string;
  method: string;
  by: string;
  at: string;
  ms: number;
  error?: string;
}

export interface MembrainPreference {
  model: string;
  effort: Effort | null;
  instructions: string;
  language: string;
  zone: string;
  notifyDevice: boolean;
  notifyWaiting: boolean;
  notifyDone: boolean;
  notifyFailed: boolean;
  machine: string | null;
  commands: boolean;
  folder: string;
  commandSeconds: number;
  closedTools: string[];
}

export interface DraftState {
  text: string;
  quote?: Quote;
  editingId?: string;
  images: ImageAttachment[];
}

export type Beside = { kind: "thinking" | "niri" | "surface"; id: string };
