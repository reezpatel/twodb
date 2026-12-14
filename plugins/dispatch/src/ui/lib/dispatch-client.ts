import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface RunnerMeta {
  os?: string;
  arch?: string;
  hostname?: string;
  version?: string;
  pid?: number;
  system?: {
    hostname?: string;
    os?: string;
    platform?: string;
    version?: string;
    reportedAt?: string;
    network?: { receiveBytesPerSecond?: number; transmitBytesPerSecond?: number };
    cpu?: { cores?: number; model?: string; usedPercent?: number };
    memory?: { totalBytes?: number; usedBytes?: number; usedPercent?: number };
    disks?: Array<{ name: string; mountpoint?: string; totalBytes: number; usedBytes: number; usedPercent: number }>;
  };
  [key: string]: unknown;
}

export interface Runner {
  id: string;
  name: string;
  status: "online" | "offline";
  meta: RunnerMeta;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface Job {
  id: string;
  runnerId: string;
  runnerName: string | null;
  resourceId: string | null;
  command: string;
  status: "running" | "completed" | "failed" | "terminated";
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
}

export interface JobLogLine {
  seq: number;
  stream: "stdout" | "stderr";
  line: string;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface EnrollToken {
  id: string;
  name: string;
  enrollCount: number;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface ExecInput {
  runnerId: string;
  resourceId?: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface CreateJobInput {
  runnerId: string;
  resourceId?: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
}

export interface ListJobsInput {
  runnerId?: string;
  resourceId?: string;
  status?: Job["status"];
  limit?: number;
}

export interface TailFollowOptions {
  signal?: AbortSignal;
  intervalMs?: number;
  afterSeq?: number;
  onError?: (error: Error) => void;
}

const asError = (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause)));

/**
 * Dispatch's browser API. Every operation is scoped by the console host; this
 * module deliberately has no fetch/auth state or process-wide singleton.
 */
export function createDispatchClient(context: ConsolePluginContext) {
  const call = <T>(method: string, payload?: unknown) => context.call<T>(method, payload);

  const runners = {
    list: () => call<Runner[]>("runners.list", {}),
    create: (input: { name?: string }) => call<{ runner: Runner; key: string }>("runners.create", input),
    delete: (name: string) => call<{ ok: boolean }>("runners.delete", { name }),
  };

  const enrollment = {
    list: () => call<EnrollToken[]>("enrollment.list", {}),
    create: (input: { name?: string; expiresInDays?: number }) => call<{ token: EnrollToken; key: string }>("enrollment.create", input),
    delete: (id: string) => call<{ ok: boolean }>("enrollment.delete", { id }),
  };

  const exec = {
    run: (input: ExecInput) => call<ExecResult>("exec.run", input),
  };

  const jobs = {
    list: (filter: ListJobsInput = {}) => call<Job[]>("jobs.list", filter),
    create: (input: CreateJobInput) => call<Job>("jobs.create", input),
    get: (id: string) => call<Job>("jobs.get", { id }),
    logs: (input: { id: string; afterSeq?: number; lines?: number }) => call<{ lines: JobLogLine[] }>("jobs.logs", input),
    terminate: (id: string) => call<Job>("jobs.terminate", { id }),
    input: (id: string, input: { data?: string; eof?: boolean }) => call<{ ok: boolean }>("jobs.input", { id, ...input }),
  };

  const config = {
    get: () => call<{ gatewayUrl: string }>("config.get", {}),
  };

  /**
   * Poll new log pages with a monotonic cursor. Only one request/timer is ever
   * outstanding, scrollback is bounded, and the returned cleanup is idempotent.
   */
  function tailFollow(
    id: string,
    onLog: (line: JobLogLine) => void,
    onDone: (status: Job["status"], exitCode: number | null) => void,
    options: TailFollowOptions = {},
  ): () => void {
    const controller = new AbortController();
    const intervalMs = Math.max(500, options.intervalMs ?? 1_500);
    const maxLines = 5_000;
    let cursor = Math.max(0, options.afterSeq ?? 0);
    let buffered: JobLogLine[] = [];
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      options.signal?.removeEventListener("abort", stop);
    };

    const schedule = () => {
      if (!stopped) timer = setTimeout(() => void poll(), intervalMs);
    };

    const poll = async (): Promise<void> => {
      if (stopped || controller.signal.aborted) return;
      try {
        // The job poll makes terminal status reliable even when the final log
        // page and process exit happen between two cursor requests.
        const [page, job] = await Promise.all([jobs.logs({ id, afterSeq: cursor, lines: 500 }), jobs.get(id)]);
        if (stopped || controller.signal.aborted) return;

        for (const line of page.lines) {
          if (line.seq <= cursor) continue;
          cursor = line.seq;
          buffered.push(line);
          if (buffered.length > maxLines) buffered = buffered.slice(-maxLines);
          onLog(line);
        }
        if (job.status !== "running") {
          onDone(job.status, job.exitCode);
          stop();
          return;
        }
        schedule();
      } catch (cause) {
        if (stopped || controller.signal.aborted) return;
        options.onError?.(asError(cause));
        stop();
      }
    };

    if (options.signal?.aborted) {
      stop();
    } else {
      options.signal?.addEventListener("abort", stop, { once: true });
      queueMicrotask(() => {
        if (!stopped) void poll();
      });
    }
    return stop;
  }

  return {
    runners,
    enrollment,
    config,
    exec,
    jobs,
    tailFollow,
    // Familiar names for the copied view hooks; all still use this instance.
    listRunners: runners.list,
    createRunner: runners.create,
    deleteRunner: runners.delete,
    listEnrollTokens: enrollment.list,
    createEnrollToken: enrollment.create,
    deleteEnrollToken: enrollment.delete,
    listJobs: jobs.list,
    createJob: jobs.create,
    getJob: jobs.get,
    jobTail: (id: string, lines = 1000) => jobs.logs({ id, lines }),
    terminateJob: jobs.terminate,
    jobInput: jobs.input,
  };
}

export type DispatchClient = ReturnType<typeof createDispatchClient>;
