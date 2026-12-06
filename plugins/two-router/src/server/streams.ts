import { randomUUID } from "node:crypto";
import type { Usage } from "./completions.js";

/**
 * In-memory buffered completion streams for plugin RPC callers (bridge.invoke is unary, ~30s cap).
 * `start` returns immediately; the upstream runs in the background and chunks are pulled with long-polling.
 */
export interface StreamResult {
  ok: boolean;
  status: number;
  usage: Usage;
  body?: string;
}
export type StreamRunner = (write: (text: string) => void, signal: AbortSignal) => Promise<StreamResult>;
export interface PollResult {
  chunks: Array<{ seq: number; data: string }>;
  nextAfter: number;
  done: boolean;
  error?: { status: number; message: string };
  status?: number;
}

export const MAX_BUFFER_CHUNKS = 4000;
export const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
export const MAX_STREAMS_PER_WORKSPACE = 32;
export const POLL_WAIT_MS = 15_000;
export const EXPIRE_MS = 5 * 60_000;

interface Entry {
  workspaceId: string;
  chunks: Array<{ seq: number; data: string }>;
  bytes: number;
  nextSeq: number;
  done: boolean;
  status?: number;
  error?: { status: number; message: string };
  controller: AbortController;
  waiters: Set<() => void>;
  timer?: NodeJS.Timeout;
}

export class StreamStore {
  private streams = new Map<string, Entry>();
  constructor(
    private opts: { maxChunks?: number; maxBytes?: number; maxPerWorkspace?: number; pollWaitMs?: number; expireMs?: number } = {},
  ) {}

  private get expireMs() {
    return this.opts.expireMs ?? EXPIRE_MS;
  }
  private touch(id: string, e: Entry) {
    clearTimeout(e.timer);
    if (!e.done) return;
    e.timer = setTimeout(() => this.streams.delete(id), this.expireMs);
    e.timer.unref?.();
  }
  private wake(e: Entry) {
    for (const w of [...e.waiters]) w();
  }

  /** Returns undefined when the workspace is at its concurrent-stream limit. */
  start(workspaceId: string, run: StreamRunner): { streamId: string } | undefined {
    let mine = 0;
    for (const e of this.streams.values()) if (e.workspaceId === workspaceId && !e.done) mine++;
    if (mine >= (this.opts.maxPerWorkspace ?? MAX_STREAMS_PER_WORKSPACE)) return undefined;
    const streamId = randomUUID();
    const e: Entry = { workspaceId, chunks: [], bytes: 0, nextSeq: 1, done: false, controller: new AbortController(), waiters: new Set() };
    this.streams.set(streamId, e);
    const maxChunks = this.opts.maxChunks ?? MAX_BUFFER_CHUNKS;
    const maxBytes = this.opts.maxBytes ?? MAX_BUFFER_BYTES;
    const write = (data: string) => {
      if (e.done) return;
      e.chunks.push({ seq: e.nextSeq++, data });
      e.bytes += data.length;
      while (e.chunks.length > 1 && (e.chunks.length > maxChunks || e.bytes > maxBytes)) e.bytes -= e.chunks.shift()!.data.length;
      this.wake(e);
    };
    const finish = () => {
      e.done = true;
      this.touch(streamId, e);
      this.wake(e);
    };
    void (async () => {
      try {
        const r = await run(write, e.controller.signal);
        e.status = r.status;
        if (!r.ok || r.body !== undefined) e.error = { status: r.status, message: r.body ?? `Upstream returned ${r.status}` };
      } catch (error) {
        e.error = e.controller.signal.aborted
          ? { status: 499, message: "cancelled" }
          : { status: 502, message: error instanceof Error ? error.message.slice(0, 300) : "stream failed" };
      } finally {
        finish();
      }
    })();
    return { streamId };
  }

  /** Long-poll: resolves as soon as chunks past `after` exist or the stream is done (or after ~15s with nothing). */
  async poll(workspaceId: string, streamId: string, after: number, signal?: AbortSignal): Promise<PollResult | undefined> {
    const e = this.streams.get(streamId);
    if (!e || e.workspaceId !== workspaceId) return undefined;
    const ready = () => e.done || e.nextSeq - 1 > after;
    if (!ready()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(finish, this.opts.pollWaitMs ?? POLL_WAIT_MS);
        function finish() {
          clearTimeout(timer);
          e!.waiters.delete(check);
          signal?.removeEventListener("abort", finish);
          resolve();
        }
        const check = () => {
          if (ready()) finish();
        };
        e.waiters.add(check);
        signal?.addEventListener("abort", finish, { once: true });
      });
    }
    const chunks = e.chunks.filter((c) => c.seq > after);
    const nextAfter = chunks.length ? chunks[chunks.length - 1]!.seq : Math.max(after, 0);
    const done = e.done && nextAfter >= e.nextSeq - 1;
    if (e.done) this.touch(streamId, e);
    return { chunks, nextAfter, done, ...(done && e.error ? { error: e.error } : {}), ...(e.status !== undefined && e.done ? { status: e.status } : {}) };
  }

  /** Aborts the upstream; the stream finishes shortly after and can still be drained by poll. */
  cancel(workspaceId: string, streamId: string): boolean {
    const e = this.streams.get(streamId);
    if (!e || e.workspaceId !== workspaceId) return false;
    e.controller.abort();
    return true;
  }
}

export const streamStore = new StreamStore();
