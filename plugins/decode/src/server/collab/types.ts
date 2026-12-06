// Wire types shared with Toodle (plugins/toodle/src/server/runtime.ts owns the producer side).
// Toodle → decode: `collab.receive` (an event per human message/mention/button click); decode → Toodle: `runtime.*` bridge calls.

export const BUTTON_CANCEL = "decode:cancel:";
export const BUTTON_ROLLBACK = "decode:rollback:";

export interface RenderedMessage {
  id: string;
  author: { id: string; type: "user" | "bot"; name: string };
  at: string;
  /** Flattened, markdown-ish text projection of the message. */
  text: string;
  attachments?: Array<{ kind: string; url?: string; assetId?: string; name?: string; alt?: string }>;
  /** What the message offered (buttons…) and its current state. */
  interactive?: Array<{ kind: string; labels: string[]; state?: string }>;
  /** Clicks on it. */
  actions?: Array<{ by: string; actionId: string; label?: string; value?: string | null; at: string }>;
}

export interface Participant {
  id: string;
  type: "user" | "bot";
  name: string;
}

export interface Trigger {
  type: "message" | "action";
  messageId: string;
  actionId?: string;
  value?: string | null;
}

/** What Toodle's durable outbox pushes (`collab.receive`). `eventId` is the idempotency key. */
export interface CollabEvent {
  eventId: string;
  kind: "message" | "action";
  workspaceId?: string;
  /** The Toodle bot that represents the agent (author of replies). */
  botId: string;
  /** The decode collaborator agent. */
  agentId: string;
  channelId: string;
  mode: "direct" | "group";
  trigger: Trigger;
  /** Last ~50 messages as of the trigger, oldest first. */
  snapshot: RenderedMessage[];
  participants: Participant[];
}

export interface RunPayload extends Omit<CollabEvent, "kind" | "eventId"> {
  workspaceId: string;
  eventId: string;
  runId: string;
  taskId: string;
  epoch: number;
  /** The status line message of this run (progress, Cancel button), edited in place. */
  statusMessageId: string;
  /** Id of the last message the previous run on this task already saw; resumed sessions only get what came after it. */
  sinceMessageId: string | null;
  /** Work note of the previous task with this user (after a completed task, a new session starts from it). */
  priorWorkNote: string | null;
  deadlineAt: string;
}

export const RUN_DEADLINE_MS = 60 * 60_000;
/** A task nobody touched for this long is closed; the next message starts a new one. */
export const TASK_IDLE_MS = 24 * 60 * 60_000;

export type CollabRunState = "queued" | "running" | "done" | "failed" | "cancelled" | "superseded" | "rolled_back";

export interface CollabTaskRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  agent_id: string;
  bot_id: string;
  session_id: string | null;
  epoch: number;
  status: "open" | "completed";
  work_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface CollabRunRow {
  run_id: string;
  event_id: string;
  task_id: string;
  workspace_id: string;
  agent_id: string;
  bot_id: string;
  channel_id: string;
  epoch: number;
  state: CollabRunState;
  session_id: string | null;
  /** Thread + message index the session had BEFORE this run — rollback truncates to here. */
  thread_id: string | null;
  start_idx: number | null;
  /** Git checkpoint taken before the run (null for non-git directories). */
  checkpoint_ref: string | null;
  checkpoint_sha: string | null;
  payload_json: string;
  trigger_message_id: string | null;
  since_message_id: string | null;
  status_message_id: string;
  reply_message_id: string | null;
  replied: number;
  note: string | null;
  deadline_at: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
