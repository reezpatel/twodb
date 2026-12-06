import { Context, Layer } from "effect";
import type { WebSocket } from "ws";

export interface RunnerSocket {
  runnerId: string;
  workspaceId: string;
  name: string;
  socket: WebSocket;
  lastSeen: number;
}
export type Frame = Record<string, unknown> & { type: string; callId?: string };

export class DispatchHub extends Context.Tag("@twodb/dispatch/Hub")<DispatchHub, RunnerHub>() {}

/** Process-local live socket registry. Durable jobs/logs remain in Postgres across reconnects. */
export class RunnerHub {
  private runners = new Map<string, RunnerSocket>();
  private byName = new Map<string, string>();
  private pending = new Map<string, { runnerId: string; resolve: (frame: Frame) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private subscribers = new Map<string, Set<(frame: Frame) => void>>();
  private pipelineRuns = new Map<string, string>();

  register(runner: RunnerSocket) {
    const previous = this.runners.get(runner.runnerId);
    if (previous && previous.socket !== runner.socket) previous.socket.close(4000, "runner reconnected");
    for (const [key, id] of this.byName) if (id === runner.runnerId) this.byName.delete(key);
    this.runners.set(runner.runnerId, runner);
    this.byName.set(`${runner.workspaceId}:${runner.name}`, runner.runnerId);
  }
  drop(runnerId: string, socket?: WebSocket) {
    const current = this.runners.get(runnerId);
    if (current && socket && current.socket !== socket) return;
    this.runners.delete(runnerId);
    for (const [key, id] of this.byName) if (id === runnerId) this.byName.delete(key);
  }
  rename(runner: RunnerSocket, name: string) {
    this.byName.delete(`${runner.workspaceId}:${runner.name}`);
    runner.name = name;
    this.byName.set(`${runner.workspaceId}:${name}`, runner.runnerId);
  }
  online(workspaceId: string, name: string) {
    const id = this.byName.get(`${workspaceId}:${name}`);
    return id ? this.runners.get(id) : undefined;
  }
  byId(workspaceId: string, id: string) {
    const runner = this.runners.get(id);
    return runner?.workspaceId === workspaceId ? runner : undefined;
  }
  isOnline(id: string) {
    return this.runners.has(id);
  }
  listOnline(workspaceId: string) {
    return [...this.runners.values()].filter((runner) => runner.workspaceId === workspaceId);
  }
  send(runner: RunnerSocket, frame: Frame, options: { reply?: boolean; timeoutMs?: number } = {}): Promise<Frame | null> {
    if (options.reply === false) {
      runner.socket.send(JSON.stringify(frame));
      return Promise.resolve(null);
    }
    const callId = String(frame.callId);
    return new Promise((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? 25_000;
      const timer = setTimeout(() => {
        this.pending.delete(callId);
        reject(new Error("Runner did not respond before the operation deadline"));
      }, timeoutMs);
      this.pending.set(callId, { runnerId: runner.runnerId, resolve, reject, timer });
      try {
        runner.socket.send(JSON.stringify(frame));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(callId);
        reject(error as Error);
      }
    });
  }
  resolve(callId: string, frame: Frame) {
    const pending = this.pending.get(callId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(callId);
    pending.resolve(frame);
  }
  failRunner(runnerId: string) {
    for (const [callId, pending] of this.pending)
      if (pending.runnerId === runnerId) {
        clearTimeout(pending.timer);
        this.pending.delete(callId);
        pending.reject(new Error("Runner disconnected"));
        this.publish(callId, { type: "error", callId, error: "Runner disconnected" });
      }
  }
  subscribe(callId: string, send: (frame: Frame) => void) {
    const subscribers = this.subscribers.get(callId) ?? new Set<(frame: Frame) => void>();
    subscribers.add(send);
    this.subscribers.set(callId, subscribers);
    return () => {
      subscribers.delete(send);
      if (!subscribers.size) this.subscribers.delete(callId);
    };
  }
  publish(callId: string, frame: Frame) {
    for (const send of this.subscribers.get(callId) ?? []) {
      try {
        send(frame);
      } catch {
        /* disconnected */
      }
    }
  }
  beginPipeline(runId: string, runnerId: string) {
    this.pipelineRuns.set(runId, runnerId);
  }
  endPipeline(runId: string) {
    this.pipelineRuns.delete(runId);
  }
  pipelineOwner(runId: string) {
    return this.pipelineRuns.get(runId);
  }
  close() {
    for (const runner of this.runners.values()) runner.socket.close(1012, "Dispatch is restarting");
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Dispatch is restarting"));
    }
    this.runners.clear();
    this.byName.clear();
    this.pending.clear();
    this.subscribers.clear();
  }
}

export const DispatchHubLive = Layer.succeed(DispatchHub, new RunnerHub());
