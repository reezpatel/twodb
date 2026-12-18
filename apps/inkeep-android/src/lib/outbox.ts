// Pending uploads: screenshots captured offline (or signed out) live in a durable outbox in the
// Rust core until they reach the server. The core emits `inkeep://outbox` whenever that changes.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface OutboxItem {
  id: string;
  createdAt: number;
  contentType: string | null;
  title: string;
  boardId: string | null;
  boardName: string | null;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: number;
}

export interface OutboxStatus {
  pending: number;
  items: OutboxItem[];
}

export const OUTBOX_EVENT = "inkeep://outbox";

export const outboxStatus = () => invoke<OutboxStatus>("outbox_status");
/** Retry everything now, ignoring backoff. Resolves with the status after the pass. */
export const outboxFlush = () => invoke<OutboxStatus>("outbox_flush");
export const outboxDiscard = (id: string) => invoke<OutboxStatus>("outbox_discard", { id });

export const onOutboxChange = (handler: (status: OutboxStatus) => void) =>
  listen<OutboxStatus>(OUTBOX_EVENT, (e) => handler(e.payload));

/** "just now" / "3 min ago" / "2 h ago" for the pending list. */
export function ago(ms: number): string {
  const d = Date.now() - ms;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.round(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)} h ago`;
  return `${Math.round(d / 86_400_000)} d ago`;
}
