import type { Bridge } from "./host.js";
import { sleep } from "./host.js";

/**
 * Dispatch client over `bridge.invoke` (delegation decode → dispatch). Same interface the legacy agent loop used.
 * Dispatch's `exec.run` is capped at ~25s, so longer commands ride `calls.start` + `calls.events` polling.
 */
export interface RunnerInfo {
  id: string;
  name: string;
  status: "online" | "offline";
  kind: "host";
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  error?: string;
}

export interface JobInfo {
  id: string;
  runnerId: string;
  resourceId: string | null;
  command: string;
  status: "running" | "completed" | "failed" | "terminated";
  exitCode: number | null;
  startedAt?: string;
  endedAt?: string | null;
}

export type CallChunk = { stream: "stdout" | "stderr"; data: string; done?: boolean; exitCode?: number | null };

/** Longest command `exec.run` takes in one RPC (dispatch ExecInput caps timeoutMs at 25s). */
export const EXEC_RUN_MAX_MS = 25_000;
const POLL_MS = 350;

export function createDispatchClient(bridge: Bridge) {
  const call = <T>(method: string, payload: unknown) => bridge("dispatch", method, payload) as Promise<T>;

  /** Streamed call — yields output chunks; the last yield carries done/exitCode. */
  async function* streamCall(runner: string, command: string, cwd: string, timeoutMs = 600_000, signal?: AbortSignal): AsyncGenerator<CallChunk> {
    const { callId } = await call<{ callId: string }>("calls.start", {
      runnerId: runner,
      command,
      cwd,
      timeoutMs: Math.min(Math.max(timeoutMs, 1), 3_600_000),
    });
    const until = Date.now() + timeoutMs + 15_000;
    let after = 0;
    for (;;) {
      if (signal?.aborted) throw signal.reason;
      const res = await call<{ events: Array<{ seq: number; type: string; stream?: string; chunk?: string; exitCode?: number | null; error?: string }> }>(
        "calls.events",
        {
          callId,
          afterSeq: after,
        },
      );
      for (const ev of res.events ?? []) {
        after = Math.max(after, ev.seq);
        if (ev.error || ev.type === "error") throw new Error(ev.error ?? "call failed");
        if (ev.type === "done") {
          if (ev.error) throw new Error(ev.error);
          yield { stream: "stdout", data: "", done: true, exitCode: ev.exitCode ?? null };
          return;
        }
        if (ev.chunk) yield { stream: ev.stream === "stderr" ? "stderr" : "stdout", data: ev.chunk };
      }
      if (Date.now() > until) throw new Error("call timed out waiting for the runner");
      await sleep(POLL_MS, signal);
    }
  }

  const listRunners = async (): Promise<RunnerInfo[]> => {
    const rows = await call<Array<{ id: string; name: string; status: "online" | "offline" }>>("runners.list", {});
    return (Array.isArray(rows) ? rows : []).map((r) => ({ id: r.id, name: r.name, status: r.status, kind: "host" as const }));
  };

  return {
    listRunners,
    async exec(runner: string, command: string, cwd: string, timeoutMs = 60_000): Promise<ExecResult> {
      if (timeoutMs <= EXEC_RUN_MAX_MS) {
        const r = await call<{ exitCode: number; stdout: string; stderr: string }>("exec.run", {
          runnerId: runner,
          command,
          cwd,
          timeoutMs: Math.max(1, timeoutMs),
        });
        return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode ?? null };
      }
      let stdout = "";
      let stderr = "";
      let exitCode: number | null = null;
      for await (const chunk of streamCall(runner, command, cwd, Math.min(timeoutMs, 600_000))) {
        if (chunk.done) exitCode = chunk.exitCode ?? null;
        else if (chunk.stream === "stderr") stderr += chunk.data;
        else stdout += chunk.data;
      }
      return { stdout, stderr, exitCode };
    },

    call: streamCall,

    /** Proxy one HTTP request to a localhost port on a runner (code-server). */
    async proxyHttp(
      runner: string,
      req: { port: number; method: string; path: string; headers?: Record<string, string>; bodyBase64?: string },
    ): Promise<{ status: number; headers: Record<string, string>; body: string }> {
      const r = await call<{ status: number; headers: Record<string, string>; bodyBase64: string }>("proxy.http", { name: runner, ...req });
      return { status: r.status, headers: r.headers ?? {}, body: r.bodyBase64 ?? "" };
    },

    createJob: (runner: string, command: string, cwd: string, resourceId?: string) =>
      call<JobInfo>("jobs.create", { runnerId: runner, command, cwd, ...(resourceId ? { resourceId } : {}) }),

    /** Recent jobs of a runner (name or id), optionally scoped to the session (`resourceId` stamped by job_start). */
    async listJobs(runner: string, sessionId?: string): Promise<JobInfo[]> {
      const list = await call<JobInfo[]>("jobs.list", { runnerId: runner, limit: 30, ...(sessionId ? { resourceId: sessionId } : {}) });
      return (Array.isArray(list) ? list : []).slice(0, 12);
    },
    getJob: (id: string) => call<JobInfo>("jobs.get", { id }),
    async terminateJob(id: string): Promise<void> {
      await call("jobs.terminate", { id });
    },
    async jobInput(id: string, data: string, eof?: boolean): Promise<void> {
      await call("jobs.input", { id, ...(eof ? { eof: true } : { data }) });
    },
    jobLogs: (id: string, afterSeq = 0) => call<{ lines: Array<{ seq: number; stream: string; line: string }> }>("jobs.logs", { id, afterSeq }),
  };
}

export type DispatchClient = ReturnType<typeof createDispatchClient>;
