import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError } from "@twodb/plugin-sdk/server";
import { DispatchRepository, newId, type JobRow, type RunnerRow } from "./repository.js";
import { DispatchHub, type RunnerSocket } from "./hub.js";
import * as D from "./domain.js";

export const dispatchError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError(() => dispatchError("invalid_input", "Invalid Dispatch input")));
const workspace = Effect.map(CurrentInvocation, (invocation) => invocation.actor.workspaceId);
type Services = DispatchRepository | DispatchHub | CurrentInvocation | import("@twodb/plugin-sdk/server").PluginDatabase;
const jsonMeta = (value: string) => {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};
const runnerOut = (row: RunnerRow, online: boolean) =>
  new D.Runner({
    id: row.id,
    name: row.name,
    status: online ? "online" : "offline",
    meta: jsonMeta(row.meta_json),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  });
const enrollmentOut = (row: any) =>
  new D.EnrollmentToken({
    id: row.id,
    name: row.name,
    enrollCount: Number(row.enroll_count),
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  });
const jobOut = (row: JobRow, runners: ReadonlyArray<RunnerRow>) =>
  new D.Job({
    id: row.id,
    runnerId: row.runner_id,
    runnerName: runners.find((runner) => runner.id === row.runner_id)?.name ?? null,
    resourceId: row.resource_id,
    command: row.command,
    status: row.status,
    exitCode: row.exit_code,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  });
const safe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : dispatchError("dispatch_operation_failed", "Dispatch operation failed", true))));
const onlineRunner = (workspaceId: string, name: string) =>
  Effect.gen(function* () {
    const hub = yield* DispatchHub;
    const runner = hub.online(workspaceId, name);
    if (!runner) return yield* dispatchError("runner_offline", `Runner “${name}” is not online`);
    return runner;
  });

const send = (hub: import("./hub.js").RunnerHub, runner: RunnerSocket, frame: Record<string, unknown>, timeoutMs = 25_000) =>
  Effect.tryPromise({
    try: async () => {
      const result = await hub.send(runner, { ...frame, type: String(frame.type), callId: frame.callId ? String(frame.callId) : newId() }, { timeoutMs });
      if (!result || result.error) throw new Error(String(result?.error ?? "Runner operation failed"));
      return result;
    },
    catch: (error) => dispatchError("runner_operation_failed", error instanceof Error ? error.message : "Runner operation failed", true),
  });

/** The runner (by name, like exec.run's runnerId) must be online AND advertise the "browsers" capability (--browsers). */
const browserRunner = (workspaceId: string, runnerName: string) =>
  Effect.gen(function* () {
    const hub = yield* DispatchHub;
    const runner = hub.online(workspaceId, runnerName);
    if (!runner) return yield* dispatchError("runner_offline", `Runner “${runnerName}” is not online`);
    const row = yield* (yield* DispatchRepository).runnerById(workspaceId, runner.runnerId);
    const meta = jsonMeta(row?.meta_json ?? "{}") as { capabilities?: unknown };
    if (!Array.isArray(meta.capabilities) || !meta.capabilities.includes("browsers"))
      return yield* dispatchError("browsers_unavailable", `Runner “${runnerName}” was not started with --browsers`);
    return runner;
  });

/** Runner reply -> RPC output. A runner-side error (missing prerequisites, bad input) is surfaced as a HostError. */
const browserOut = (result: Record<string, unknown>) => ({ instances: Array.isArray(result.instances) ? result.instances : [] });

export const handlers = {
  "runners.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(Schema.Struct({}), input ?? {});
        const repo = yield* DispatchRepository;
        const hub = yield* DispatchHub;
        return (yield* repo.listRunners(yield* workspace)).map((runner) => runnerOut(runner, hub.isOnline(runner.id)));
      }),
    ),
  "runners.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateRunnerInput, input);
        const repo = yield* DispatchRepository;
        const result = yield* repo.createRunner({ workspaceId: yield* workspace, name: body.name?.trim() || undefined });
        return { runner: runnerOut(result.runner, false), key: result.key };
      }),
    ),
  "runners.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.RunnerNameInput, input);
        const repo = yield* DispatchRepository;
        const hub = yield* DispatchHub;
        const ws = yield* workspace;
        hub.online(ws, body.name)?.socket.close(4404, "runner deleted");
        return { ok: yield* repo.deleteRunner(ws, body.name) };
      }),
    ),
  "enrollment.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(Schema.Struct({}), input ?? {});
        const repo = yield* DispatchRepository;
        return (yield* repo.listEnrollment(yield* workspace)).map(enrollmentOut);
      }),
    ),
  "enrollment.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateEnrollmentInput, input);
        const result = yield* (yield* DispatchRepository).createEnrollment(yield* workspace, body.name?.trim() || undefined, body.expiresInDays);
        return { token: enrollmentOut(result.token), key: result.key };
      }),
    ),
  "enrollment.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        return { ok: yield* (yield* DispatchRepository).deleteEnrollment(yield* workspace, body.id) };
      }),
    ),
  "exec.run": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ExecInput, input);
        const ws = yield* workspace;
        const hub = yield* DispatchHub;
        const runner = yield* onlineRunner(ws, body.runnerId);
        const started = Date.now();
        const result = yield* send(
          hub,
          runner,
          { type: "exec", command: body.command, cwd: body.cwd, env: body.env, timeoutMs: body.timeoutMs },
          Math.min((body.timeoutMs ?? 15_000) + 2_000, 28_000),
        );
        const stdout = String(result.stdout ?? "");
        const stderr = String(result.stderr ?? "");
        yield* (yield* DispatchRepository).appendExecLog({
          workspaceId: ws,
          runnerId: runner.runnerId,
          resourceId: body.resourceId ?? null,
          command: body.command,
          stream: "stdout",
          chunk: stdout,
        });
        return new D.ExecResult({ exitCode: Number(result.exitCode ?? -1), stdout, stderr, durationMs: Date.now() - started });
      }),
    ),
  "calls.start": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CallInput, input);
        const hub = yield* DispatchHub;
        const runner = yield* onlineRunner(yield* workspace, body.runnerId);
        const callId = newId();
        yield* (yield* DispatchRepository).createCall(yield* workspace, runner.runnerId, callId);
        yield* Effect.tryPromise({
          try: () =>
            hub.send(runner, { type: "call", callId, command: body.command, cwd: body.cwd, env: body.env, timeoutMs: body.timeoutMs }, { reply: false }),
          catch: () => dispatchError("runner_unavailable", "Unable to start streamed call", true),
        });
        return { callId, runnerName: runner.name };
      }),
    ),
  "calls.events": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CallEventsInput, input);
        return { events: yield* (yield* DispatchRepository).callEvents(yield* workspace, body.callId, body.afterSeq) };
      }),
    ),
  "jobs.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateJobInput, input);
        const ws = yield* workspace;
        const hub = yield* DispatchHub;
        const runner = yield* onlineRunner(ws, body.runnerId);
        const repo = yield* DispatchRepository;
        const job = yield* repo.createJob(ws, runner.runnerId, body.command, body.resourceId ?? null);
        yield* Effect.tryPromise({
          try: () => hub.send(runner, { type: "jobCreate", jobId: job.id, command: body.command, cwd: body.cwd, env: body.env }, { reply: false }),
          catch: () => dispatchError("runner_unavailable", "Unable to hand job to runner", true),
        });
        return jobOut(job, yield* repo.listRunners(ws));
      }),
    ),
  "jobs.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListJobsInput, input ?? {});
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        let runnerId = body.runnerId;
        if (runnerId) runnerId = (yield* repo.runnerByName(ws, runnerId))?.id ?? runnerId;
        const [jobs, runners] = yield* Effect.all([repo.listJobs(ws, { ...body, runnerId }), repo.listRunners(ws)]);
        return jobs.map((job) => jobOut(job, runners));
      }),
    ),
  "jobs.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        const job = yield* repo.getJob(ws, body.id);
        if (!job) return yield* dispatchError("job_not_found", "Job not found");
        return jobOut(job, yield* repo.listRunners(ws));
      }),
    ),
  "jobs.logs": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.JobLogsInput, input);
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        if (!(yield* repo.getJob(ws, body.id))) return yield* dispatchError("job_not_found", "Job not found");
        return { lines: yield* repo.jobLogs(ws, body.id, body.afterSeq, body.lines) };
      }),
    ),
  "jobs.terminate": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        const hub = yield* DispatchHub;
        const job = yield* repo.getJob(ws, body.id);
        if (!job) return yield* dispatchError("job_not_found", "Job not found");
        const runner = hub.byId(ws, job.runner_id);
        if (!runner) return yield* dispatchError("runner_offline", "Runner is offline");
        yield* Effect.tryPromise({
          try: () => hub.send(runner, { type: "jobSignal", jobId: job.id, signal: "terminate" }, { reply: false }),
          catch: () => dispatchError("runner_unavailable", "Unable to terminate job", true),
        });
        return jobOut(job, yield* repo.listRunners(ws));
      }),
    ),
  "jobs.input": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.JobInput, input);
        if (!body.data && !body.eof) return yield* dispatchError("invalid_input", "Data or EOF is required");
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        const hub = yield* DispatchHub;
        const job = yield* repo.getJob(ws, body.id);
        if (!job) return yield* dispatchError("job_not_found", "Job not found");
        if (job.status !== "running") return yield* dispatchError("job_finished", `Job is ${job.status}`);
        const runner = hub.byId(ws, job.runner_id);
        if (!runner) return yield* dispatchError("runner_offline", "Runner is offline");
        yield* send(hub, runner, { type: "jobInput", jobId: job.id, data: body.data, eof: body.eof ?? false }, 10_000);
        return { ok: true };
      }),
    ),
  "pipelines.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(Schema.Struct({}), input ?? {});
        const ws = yield* workspace;
        const repo = yield* DispatchRepository;
        const hub = yield* DispatchHub;
        return (yield* repo.listRunners(ws))
          .filter((runner) => hub.isOnline(runner.id))
          .flatMap((runner) => {
            const meta = jsonMeta(runner.meta_json) as any;
            return Array.isArray(meta.capabilities) && meta.capabilities.includes("ai-pipelines")
              ? [{ runnerId: runner.name, runnerName: runner.name, gpu: meta.gpu ?? null, pipelines: meta.pipelines ?? [] }]
              : [];
          });
      }),
    ),
  "pipelines.run": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.PipelineRunInput, input);
        const hub = yield* DispatchHub;
        const runner = yield* onlineRunner(yield* workspace, body.runnerId);
        const started = Date.now();
        hub.beginPipeline(body.runId, runner.runnerId);
        const result = yield* send(
          hub,
          runner,
          { type: "pipelineRun", runId: body.runId, pipeline: body.pipeline, params: body.params ?? {}, assets: body.assets ?? {}, timeoutMs: 25_000 },
          28_000,
        ).pipe(Effect.ensuring(Effect.sync(() => hub.endPipeline(body.runId))));
        return {
          output: result.output ?? null,
          files: result.files ?? [],
          stdout: String(result.stdout ?? ""),
          stderr: String(result.stderr ?? ""),
          durationMs: Date.now() - started,
        };
      }),
    ),
  "proxy.http": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ProxyHttpInput, input);
        const hub = yield* DispatchHub;
        const runner = yield* onlineRunner(yield* workspace, body.name);
        const callId = newId();
        const chunks: Buffer[] = [];
        let status = 502;
        let headers: Record<string, string> = {};
        let done = false;
        let failure: string | null = null;
        const unsubscribe = hub.subscribe(callId, (frame) => {
          if (frame.type === "proxyHttpResponse") {
            status = Number(frame.status) || 502;
            headers = Object.fromEntries(Object.entries((frame.headers as Record<string, string>) ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
          }
          if (frame.type === "proxyHttpChunk") chunks.push(Buffer.from(String(frame.dataBase64 ?? ""), "base64"));
          if (frame.type === "proxyHttpEnd") done = true;
          // hub.failRunner publishes this when the runner's socket drops mid-request.
          if (frame.type === "error") failure = String(frame.error ?? "Runner disconnected");
        });
        const timeoutMs = body.timeoutMs ?? D.PROXY_TIMEOUT_DEFAULT_MS;
        const result = yield* Effect.tryPromise({
          try: async () => {
            try {
              // The runner acks at once (before streaming), so this deadline only covers the hand-off.
              await hub.send(
                runner,
                {
                  type: "proxyHttp",
                  callId,
                  port: body.port,
                  method: body.method,
                  path: body.path,
                  headers: body.headers ?? {},
                  bodyBase64: body.bodyBase64 ?? "",
                },
                { timeoutMs: Math.min(28_000, timeoutMs === 0 ? 28_000 : timeoutMs + 3_000) },
              );
              // timeoutMs 0 means no limit: keep waiting until the runner finishes or its socket drops.
              const until = timeoutMs === 0 ? Number.POSITIVE_INFINITY : Date.now() + timeoutMs;
              // hub.failRunner only reaches requests still awaiting their ack; this one was acked, so also notice the runner
              // dropping from the hub (same socket, not a reconnect) - otherwise timeoutMs 0 would wait forever.
              while (!done && failure === null && Date.now() < until) {
                if (hub.online(runner.workspaceId, runner.name)?.socket !== runner.socket) failure = "Runner disconnected";
                else await new Promise((resolve) => setTimeout(resolve, 25));
              }
              if (failure !== null) throw new Error(failure);
              if (!done) throw new Error("Runner proxy response timed out");
              return { status, headers, bodyBase64: Buffer.concat(chunks).toString("base64") };
            } finally {
              unsubscribe();
            }
          },
          catch: (error) => dispatchError("proxy_failed", error instanceof Error && error.message ? `Runner HTTP proxy failed: ${error.message}` : "Runner HTTP proxy failed", true),
        });
        return result;
      }),
    ),

  // ======================================================== Browsers ====
  // The runner's "browsers" capability (apps/two-runner/browsers.go): one headed Chromium per space. ensure is asynchronous on the
  // runner (it installs and starts browsers in the background), so callers poll browser.list / browser.status.
  "browser.ensure": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BrowserEnsureInput, input);
        const runner = yield* browserRunner(yield* workspace, body.runnerId);
        const result = yield* send(yield* DispatchHub, runner, { type: "browserEnsure", spaces: [...new Set(body.spaces)] }, 20_000);
        return browserOut(result);
      }),
    ),
  "browser.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BrowserListInput, input);
        const runner = yield* browserRunner(yield* workspace, body.runnerId);
        return browserOut(yield* send(yield* DispatchHub, runner, { type: "browserList" }, 15_000));
      }),
    ),
  "browser.status": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BrowserSpaceInput, input);
        const runner = yield* browserRunner(yield* workspace, body.runnerId);
        return browserOut(yield* send(yield* DispatchHub, runner, { type: "browserStatus", space: body.space }, 15_000));
      }),
    ),
  "browser.stop": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BrowserSpaceInput, input);
        const runner = yield* browserRunner(yield* workspace, body.runnerId);
        return browserOut(yield* send(yield* DispatchHub, runner, { type: "browserStop", space: body.space, wipe: body.wipe === true }, 20_000));
      }),
    ),
  "browser.wipe": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.BrowserSpaceInput, input);
        const runner = yield* browserRunner(yield* workspace, body.runnerId);
        return browserOut(yield* send(yield* DispatchHub, runner, { type: "browserWipe", space: body.space }, 20_000));
      }),
    ),
};

export type DispatchHandlers = typeof handlers;
