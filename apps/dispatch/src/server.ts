import Fastify, { type FastifyRequest, type FastifyReply } from "fastify";
import { BODY_LIMIT, webappRewriteUrl, registerWebapp, webappDist } from "@twodb/twodb-core/webapp";
import websocket from "@fastify/websocket";
import { createPgDb } from "@twodb/core-data/db";

import { dispatchManifest } from "./manifest.js";
import type { DispatchConfig } from "./config.js";
import { applySchema, type DispatchDb, type JobRow, type MicrovmRow } from "./db/schema.js";
import { createDispatchRepo, generateEnrollmentKey, newId } from "./db/repository.js";
import type { DispatchRepo } from "./db/repository.js";
import { readForwardedContext } from "./gateway-context.js";
import { DispatchHub } from "./ws/hub.js";
import { registerRunnerWs, setPipelineSvcFetch } from "./ws/runner-ws.js";
import { registerArchiveStore, readLatestArchive, archiveExists } from "./ws/archive-store.js";
import * as fs from "node:fs/promises";

/** In-memory replay buffers per callId — bounded; enough for slow SSE joiners
 *  to see the transcript since the call started. Mirrors the legacy runner
 *  manager's behavior without a DB row per chunk. */
const CALL_BUFFERS = new Map<string, { frame: Record<string, unknown>; at: number }[]>();
const CALL_BUFFER_MAX = 500;

function bufferCall(callId: string, frame: Record<string, unknown>): void {
  let buf = CALL_BUFFERS.get(callId);
  if (!buf) {
    buf = [];
    CALL_BUFFERS.set(callId, buf);
  }
  buf.push({ frame, at: Date.now() });
  if (buf.length > CALL_BUFFER_MAX) buf.splice(0, buf.length - CALL_BUFFER_MAX);
  if (frame.type === "done") {
    // keep the final state around for a short tail window, then drop
    setTimeout(() => CALL_BUFFERS.delete(callId), 60_000).unref();
  }
}

function requireCtx(req: FastifyRequest, reply: FastifyReply): { workspaceId: string } | null {
  const ctx = readForwardedContext(req);
  if (!ctx) {
    void reply.code(401).send({ error: "unauthorized" });
    return null;
  }
  return { workspaceId: ctx.workspaceId };
}

async function sseHeaders(reply: FastifyReply): Promise<void> {
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
}

function sseWrite(reply: FastifyReply, event: string, data: unknown): boolean {
  if (reply.raw.writableEnded) return false;
  reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

export async function buildServer(
  config: DispatchConfig,
  deps: {
    storage?: import("@twodb/core-data/storage").StorageAdapter | null;
    serviceFetch?: (audience: string, workspaceId: string, path: string, init?: RequestInit & { scopes?: string[] }) => Promise<Response>;
  } = {},
) {
  // /app archive store lives in the install's shared S3 bucket (prefix-scoped
  // by the control plane) — mandatory, no local fallback.
  const archiveStorage = deps.storage;
  if (!archiveStorage) throw new Error("dispatch: S3 storage required (control plane must have TWODB_S3_* configured)");
  const app = Fastify({ rewriteUrl: webappRewriteUrl, logger: true, bodyLimit: BODY_LIMIT });
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  await app.register(websocket);

  const db = createPgDb<DispatchDb>({ connectionString: config.DATABASE_URL, schema: "dispatch" });
  await applySchema(db);
  const repo: DispatchRepo = createDispatchRepo(db);
  const hub = new DispatchHub(repo);
  registerArchiveStore(hub, repo, archiveStorage);

  // Pull-registration (docker-install flow).

  // --- runner WS (auth = runner key, not session) --------------------------
  registerRunnerWs(app, hub, repo, archiveStorage);
  setPipelineSvcFetch(async (workspaceId, path, body) => {
    if (!deps.serviceFetch) throw new Error("no platform connection for service calls");
    const res = await deps.serviceFetch("toolkit", workspaceId, path, {
      method: "POST",
      scopes: ["toolkit.runs.upload"],
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* plain text */
    }
    return { ok: res.ok, status: res.status, body: parsed };
  });

  // --- runners ---------------------------------------------------------------
  app.post("/runners", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as { name?: string; kind?: "host" | "microvm-host"; meta?: Record<string, unknown> };
    if (body.name) {
      const existing = await repo.getRunnerByName(ctx.workspaceId, body.name);
      if (existing) return reply.code(409).send({ error: `runner "${body.name}" already exists` });
    }
    const { runner, key } = await repo.createRunner({
      workspaceId: ctx.workspaceId,
      name: body.name,
      kind: body.kind,
      meta: body.meta,
    });
    return {
      runner: { ...runner, meta: JSON.parse(runner.meta_json), key: undefined },
      key,
    };
  });

  app.get("/runners", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const runners = await repo.listRunners(ctx.workspaceId);
    return runners.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      status: r.status,
      meta: JSON.parse(r.meta_json),
      lastSeenAt: r.last_seen_at,
      createdAt: r.created_at,
    }));
  });

  app.delete("/runners/:name", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { name } = req.params as { name: string };
    const row = await repo.getRunnerByName(ctx.workspaceId, name);
    if (!row) return reply.code(404).send({ error: "not found" });
    if (hub.isOnline(row.id)) {
      const online = hub.getOnlineRunner(ctx.workspaceId, name);
      online?.socket.close(4404, "runner deleted");
    }
    const ok = await repo.deleteRunner(ctx.workspaceId, name);
    return { ok };
  });

  function mustRunner(ctx: { workspaceId: string }, name: string, reply: FastifyReply) {
    const online = hub.getOnlineRunner(ctx.workspaceId, name);
    if (!online) {
      void reply.code(404).send({ error: `runner "${name}" is not online` });
      return null;
    }
    return online;
  }

  // --- enrollment tokens -------------------------------------------------------
  // Shared bootstrap credentials: mint a token once, any number of machines
  // can enroll with it (each gets its own runner row + key). The token
  // itself never executes anything.
  app.post("/enroll-tokens", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as { name?: string; expiresInDays?: number };
    const key = generateEnrollmentKey();
    const row = await repo.createEnrollmentToken({
      workspaceId: ctx.workspaceId,
      name: body.name?.trim() || `enroll-${newId().slice(-4)}`,
      key,
      expiresInDays: body.expiresInDays,
    });
    return {
      token: {
        id: row.id,
        name: row.name,
        enrollCount: row.enroll_count,
        lastUsedAt: row.last_used_at,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      },
      key,
    };
  });

  app.get("/enroll-tokens", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const rows = await repo.listEnrollmentTokens(ctx.workspaceId);
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      enrollCount: t.enroll_count,
      lastUsedAt: t.last_used_at,
      expiresAt: t.expires_at,
      createdAt: t.created_at,
    }));
  });

  app.delete("/enroll-tokens/:id", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { id } = req.params as { id: string };
    const ok = await repo.deleteEnrollmentToken(ctx.workspaceId, id);
    return { ok };
  });

  // --- ai pipelines ------------------------------------------------------------
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

  app.get("/pipelines", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const out: Array<{ runnerId: string; runnerName: string; gpu: string | null; pipelines: unknown[] }> = [];
    for (const r of await repo.listRunners(ctx.workspaceId)) {
      if (!hub.isOnline(r.id)) continue;
      const meta = JSON.parse(r.meta_json) as { capabilities?: string[]; pipelines?: unknown[]; gpu?: string };
      if (!meta.capabilities?.includes("ai-pipelines")) continue;
      out.push({ runnerId: r.name, runnerName: r.name, gpu: meta.gpu ?? null, pipelines: meta.pipelines ?? [] });
    }
    return out;
  });

  app.post("/pipelines/run", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as {
      runnerId?: string;
      pipeline?: string;
      runId?: string;
      params?: Record<string, unknown>;
      assets?: Record<string, unknown>;
      timeoutMs?: number;
    };
    if (!body.runnerId || !body.pipeline || !body.runId) return reply.code(400).send({ error: "runnerId, pipeline and runId are required" });
    const runner = mustRunner(ctx, body.runnerId, reply);
    if (!runner) return reply;
    const timeoutMs = Math.min(body.timeoutMs ?? FOUR_HOURS_MS, FOUR_HOURS_MS);
    hub.beginPipelineRun(body.runId, runner.runnerId);
    const started = Date.now();
    try {
      const res = (await hub.sendToRunner(
        runner,
        {
          type: "pipelineRun",
          callId: newId(),
          runId: body.runId,
          pipeline: body.pipeline,
          params: body.params ?? {},
          assets: body.assets ?? {},
          timeoutMs,
          // the runner enforces timeoutMs itself; this outer wait only has to outlive it (queueing + transfers included)
        },
        { timeoutMs: timeoutMs + 10 * 60_000 },
      )) as Record<string, any>;
      if (res.error) return reply.code(422).send({ error: res.error, stdout: res.stdout ?? "", stderr: res.stderr ?? "" });
      return {
        output: res.output ?? null,
        files: res.files ?? [],
        stdout: String(res.stdout ?? ""),
        stderr: String(res.stderr ?? ""),
        durationMs: Date.now() - started,
      };
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message });
    } finally {
      hub.endPipelineRun(body.runId);
    }
  });

  // --- exec (one-shot) -------------------------------------------------------
  app.post("/exec", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as {
      runnerId: string;
      resourceId?: string;
      command: string;
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
    };
    if (!body?.runnerId || !body?.command) return reply.code(400).send({ error: "runnerId and command are required" });
    const runner = mustRunner(ctx, body.runnerId, reply);
    if (!runner) return reply;
    const started = Date.now();
    const result = await hub.sendToRunner(
      runner,
      {
        type: "exec",
        callId: newId(),
        command: body.command,
        cwd: body.cwd,
        env: body.env,
        timeoutMs: body.timeoutMs,
      },
      { timeoutMs: body.timeoutMs ? body.timeoutMs + 10_000 : 60_000 },
    );
    void repo
      .appendExecLog({
        workspaceId: ctx.workspaceId,
        runnerId: runner.runnerId,
        resourceId: body.resourceId ?? null,
        command: body.command,
        stream: "stdout",
        chunk: String((result as any)?.stdout ?? ""),
      })
      .catch(() => {});
    return {
      exitCode: Number((result as any)?.exitCode ?? -1),
      stdout: String((result as any)?.stdout ?? ""),
      stderr: String((result as any)?.stderr ?? ""),
      durationMs: Date.now() - started,
    };
  });

  // --- call (streamed) -------------------------------------------------------
  app.post("/calls", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as {
      runnerId: string;
      resourceId?: string;
      command: string;
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
    };
    if (!body?.runnerId || !body?.command) return reply.code(400).send({ error: "runnerId and command are required" });
    const runner = mustRunner(ctx, body.runnerId, reply);
    if (!runner) return reply;
    const callId = newId();
    // Collect into the replay buffer while subscribers stream live.
    const unsubBuffer = hub.subscribe(callId, (frame) => bufferCall(callId, frame));
    void unsubBuffer;
    await hub.sendToRunner(
      runner,
      {
        type: "call",
        callId,
        command: body.command,
        cwd: body.cwd,
        env: body.env,
        timeoutMs: body.timeoutMs,
      },
      { reply: false },
    );
    return { callId, runnerName: runner.name };
  });

  app.get("/calls/:callId/stream", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { callId } = req.params as { callId: string };
    await sseHeaders(reply);
    const replay = CALL_BUFFERS.get(callId) ?? [];
    let done = false;
    for (const { frame } of replay) {
      if (frame.type === "output") sseWrite(reply, "output", { stream: frame.stream, chunk: frame.chunk });
      if (frame.type === "done") done = true;
    }
    if (done || !CALL_BUFFERS.has(callId)) {
      reply.raw.end();
      return reply;
    }
    const unsub = hub.subscribe(callId, (frame) => {
      if (frame.type === "output") {
        sseWrite(reply, "output", { stream: frame.stream, chunk: frame.chunk });
      } else if (frame.type === "done") {
        sseWrite(reply, "done", { exitCode: frame.exitCode });
        reply.raw.end();
      } else if (frame.type === "error") {
        sseWrite(reply, "error", { error: frame.error });
        reply.raw.end();
      }
    });
    req.raw.on("close", () => unsub());
    return reply;
  });

  // --- jobs ------------------------------------------------------------------
  app.post("/jobs", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as {
      runnerId: string;
      resourceId?: string;
      command: string;
      cwd?: string;
      env?: Record<string, string>;
    };
    if (!body?.runnerId || !body?.command) return reply.code(400).send({ error: "runnerId and command are required" });
    const runner = mustRunner(ctx, body.runnerId, reply);
    if (!runner) return reply;
    const job = await repo.createJob({
      workspaceId: ctx.workspaceId,
      runnerId: runner.runnerId,
      resourceId: body.resourceId ?? null,
      command: body.command,
    });
    void hub.sendToRunner(
      runner,
      {
        type: "jobCreate",
        callId: newId(),
        jobId: job.id,
        command: body.command,
        cwd: body.cwd,
        env: body.env,
      },
      { reply: false },
    );
    return jobOut(job, new Map([[runner.runnerId, runner.name]]));
  });

  /** Raw job row -> the API shape (camelCase, runner resolved by name). */
  // --- Job history cleanup: once a day, drop finished jobs older than 3 days.
  const JOB_RETENTION_DAYS = Number(process.env.DISPATCH_JOB_RETENTION_DAYS ?? 3);
  const pruneJobs = async () => {
    try {
      const cutoff = new Date(Date.now() - JOB_RETENTION_DAYS * 86_400_000).toISOString();
      const n = await repo.pruneFinishedJobs(cutoff);
      if (n > 0) app.log.info({ removed: n }, "pruned old jobs");
    } catch (e) {
      app.log.warn({ err: e }, "job prune failed");
    }
  };
  const pruneTimer = setInterval(() => void pruneJobs(), 86_400_000);
  pruneTimer.unref();
  setTimeout(() => void pruneJobs(), 30_000).unref(); // catch up after a restart
  app.addHook("onClose", async () => clearInterval(pruneTimer));

  /** runnerId -> name for every runner in the workspace (online or not). */
  async function runnerNames(workspaceId: string): Promise<Map<string, string>> {
    return new Map((await repo.listRunners(workspaceId)).map((r) => [r.id, r.name]));
  }

  function jobOut(job: JobRow, hubNames: Map<string, string>) {
    return {
      id: job.id,
      runnerId: job.runner_id,
      runnerName: hubNames.get(job.runner_id) ?? null,
      resourceId: job.resource_id,
      command: job.command,
      status: job.status,
      exitCode: job.exit_code,
      startedAt: job.started_at,
      endedAt: job.ended_at,
    };
  }

  app.get("/jobs", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const q = req.query as Record<string, string>;
    const jobs = await repo.listJobs(ctx.workspaceId, {
      runnerId: q.runnerId,
      resourceId: q.resourceId,
      status: q.status,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    const hubNames = await runnerNames(ctx.workspaceId);
    return jobs.map((j) => jobOut(j, hubNames));
  });

  app.get("/jobs/:id", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { id } = req.params as { id: string };
    const job = await repo.getJob(ctx.workspaceId, id);
    if (!job) return reply.code(404).send({ error: "not found" });
    const hubNames = await runnerNames(ctx.workspaceId);
    return jobOut(job, hubNames);
  });

  app.post("/jobs/:id/terminate", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { id } = req.params as { id: string };
    const job = await repo.getJob(ctx.workspaceId, id);
    if (!job) return reply.code(404).send({ error: "not found" });
    // Find the runner owning this job (online by name, else first online in ws).
    let runner = hub.listOnline(ctx.workspaceId).find((r) => r.runnerId === job.runner_id);
    if (!runner) return reply.code(409).send({ error: "runner is offline" });
    await hub.sendToRunner(runner, { type: "jobSignal", jobId: id, signal: "terminate" }, { reply: false });
    const updated = await repo.getJob(ctx.workspaceId, id);
    return updated ? jobOut(updated, new Map([[runner.runnerId, runner.name]])) : { ok: true };
  });

  /** Feed stdin to a running job (interactive programs: REPLs, prompts,
   *  long-lived watchers). data is raw text; eof=1 closes the job's stdin
   *  so anything reading to EOF finishes. */
  app.post("/jobs/:id/input", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { id } = req.params as { id: string };
    const job = await repo.getJob(ctx.workspaceId, id);
    if (!job) return reply.code(404).send({ error: "not found" });
    if (job.status !== "running") return reply.code(409).send({ error: `job is ${job.status}` });
    const runner = hub.listOnline(ctx.workspaceId).find((r) => r.runnerId === job.runner_id);
    if (!runner) return reply.code(409).send({ error: "runner is offline" });
    const body = (req.body ?? {}) as { data?: string; eof?: boolean };
    if (!body.data && !body.eof) return reply.code(400).send({ error: "data or eof is required" });
    const res = await hub.sendToRunner(
      runner,
      {
        type: "jobInput",
        callId: newId(),
        jobId: id,
        data: body.data,
        eof: body.eof ?? false,
      },
      { timeoutMs: 10_000 },
    );
    if (!res || res.error) return reply.code(422).send({ error: (res as any)?.error ?? "input failed" });
    return { ok: true };
  });

  app.get("/jobs/:id/tail", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { id } = req.params as { id: string };
    const job = await repo.getJob(ctx.workspaceId, id);
    if (!job) return reply.code(404).send({ error: "not found" });
    const q = req.query as { lines?: string; follow?: string };
    const lines = q.lines ? Number(q.lines) : 1000;

    if (!q.follow || q.follow === "0") {
      const logs = await repo.jobLogs(id, 0);
      return { lines: logs.slice(-lines) };
    }

    // SSE follow: replay what's in the DB, then keep streaming.
    await sseHeaders(reply);
    let afterSeq = 0;
    let finished = false;
    const replay = await repo.jobLogs(id, 0);
    for (const l of replay.slice(-lines)) {
      afterSeq = Math.max(afterSeq, l.seq);
      sseWrite(reply, "log", l);
    }
    if (job.status !== "running") {
      sseWrite(reply, "done", { status: job.status, exitCode: job.exit_code });
      reply.raw.end();
      return reply;
    }
    let liveSeq = afterSeq;
    const unsub = hub.subscribe(`job:${id}`, (frame) => {
      if (frame.type === "jobLog") {
        sseWrite(reply, "log", { seq: frame.seq, stream: frame.stream, line: frame.line });
      } else if (frame.type === "jobStatus") {
        sseWrite(reply, "done", { status: frame.status, exitCode: frame.exitCode });
        finished = true;
        reply.raw.end();
      }
    });
    // Fallback poll while the WS path may have dropped frames: catch DB rows
    // the hub fanout missed (e.g. dispatch restarted mid-job).
    const poll = setInterval(async () => {
      if (finished || reply.raw.writableEnded) return;
      const rows = await repo.jobLogs(id, liveSeq).catch(() => []);
      for (const r of rows) {
        liveSeq = Math.max(liveSeq, r.seq);
        sseWrite(reply, "log", r);
      }
      const fresh = await repo.getJob(ctx.workspaceId, id).catch(() => undefined);
      if (fresh && fresh.status !== "running" && !finished) {
        finished = true;
        sseWrite(reply, "done", { status: fresh.status, exitCode: fresh.exit_code });
        reply.raw.end();
      }
    }, 2_000);
    poll.unref();
    req.raw.on("close", () => {
      clearInterval(poll);
      unsub();
    });
    return reply;
  });

  // --- microvms ---------------------------------------------------------------
  const DEFAULT_IDLE_SEC = Number(process.env.DISPATCH_VM_IDLE_SEC ?? 900);
  const DEFAULT_ARCHIVE_DAYS = Number(process.env.DISPATCH_VM_ARCHIVE_DAYS ?? 7);

  /** Raw microvm row -> the API shape (camelCase). */
  function vmOut(vm: MicrovmRow, hubNames: Map<string, string>) {
    return {
      id: vm.id,
      identifier: vm.identifier,
      runnerId: vm.runner_id,
      runnerName: hubNames.get(vm.runner_id) ?? null,
      status: vm.status,
      cid: vm.cid,
      bootCount: vm.boot_count,
      lastActiveAt: vm.last_active_at,
      createdAt: vm.created_at,
      archivedAt: vm.archived_at,
    };
  }

  app.post("/microvms/boot", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as {
      runnerId?: string;
      identifier: string;
      memMb?: number;
      vcpu?: number;
      idleShutdownSec?: number;
    };
    if (!body?.identifier) return reply.code(400).send({ error: "identifier is required" });
    // Runner selection: explicit runnerId (name) wins; without one, an
    // existing VM row names its runner (resume on the same host), else the
    // first online microvm-host boots a fresh VM.
    let vm = await repo.getMicrovm(ctx.workspaceId, body.identifier);
    let runnerName = body.runnerId ?? null;
    if (!runnerName && vm) {
      for (const online of hub.listOnline(ctx.workspaceId)) {
        if (online.runnerId === vm.runner_id) {
          runnerName = online.name;
          break;
        }
      }
    }
    if (!runnerName) {
      const fallback = hub.listOnline(ctx.workspaceId).find((r) => true);
      if (fallback) runnerName = fallback.name;
    }
    if (!runnerName) return reply.code(409).send({ error: "no online runner to boot on" });
    const runner = mustRunner(ctx, runnerName, reply);
    if (!runner) return reply;
    // Any previous lifecycle (idle-stopped or archived) means /app lives in
    // the archive store — the runner restores it. Rows get pruned; archives
    // outlive them, so a stored archive also forces resume.
    const hasArchive = await archiveExists(archiveStorage, body.identifier);
    const resume = hasArchive || Boolean(vm && (vm.status === "idle-stopped" || vm.status === "archived" || vm.status === "failed"));
    if (vm && vm.status === "archived") {
      // Resuming past the archive window: fresh row, archive still restored.
      await repo.deleteMicrovm(ctx.workspaceId, body.identifier);
    }
    const callId = newId();
    const res = await hub.sendToRunner(
      runner,
      {
        type: "vmBoot",
        callId,
        identifier: body.identifier,
        cid: vm?.cid ?? null,
        resume,
        memMb: body.memMb,
        vcpu: body.vcpu,
        idleShutdownSec: body.idleShutdownSec ?? DEFAULT_IDLE_SEC,
      },
      { timeoutMs: 60_000 },
    );
    if (!res || res.error) return reply.code(422).send({ error: (res as any)?.error ?? "boot failed" });
    if (!vm) {
      vm = await repo.createMicrovm({
        workspaceId: ctx.workspaceId,
        runnerId: runner.runnerId,
        identifier: body.identifier,
        cid: Number((res as any)?.cid ?? 0) || null,
        meta: { memMb: body.memMb, vcpu: body.vcpu, idleShutdownSec: body.idleShutdownSec ?? DEFAULT_IDLE_SEC },
      });
    } else {
      await repo.touchMicrovm(vm.id, {
        status: "running",
        cid: Number((res as any)?.cid ?? 0) || vm.cid,
        last_active_at: new Date().toISOString(),
        archived_at: null,
      });
      vm = await repo.getMicrovm(ctx.workspaceId, body.identifier);
    }
    return vmOut(vm!, new Map([[runner.runnerId, runner.name]]));
  });

  app.post("/microvms/exec", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const body = (req.body ?? {}) as { runnerId: string; identifier: string; command: string; cwd?: string; timeoutMs?: number };
    if (!body?.runnerId || !body?.identifier || !body?.command) {
      return reply.code(400).send({ error: "runnerId, identifier and command are required" });
    }
    const runner = mustRunner(ctx, body.runnerId, reply);
    if (!runner) return reply;
    const started = Date.now();
    const res = await hub.sendToRunner(
      runner,
      {
        type: "vmExec",
        callId: newId(),
        identifier: body.identifier,
        command: body.command,
        cwd: body.cwd,
        timeoutMs: body.timeoutMs,
      },
      { timeoutMs: (body.timeoutMs ?? 30_000) + 30_000 },
    );
    if (!res || res.error) return reply.code(422).send({ error: (res as any)?.error ?? "vm exec failed" });
    const vm = await repo.getMicrovm(ctx.workspaceId, body.identifier);
    if (vm) await repo.touchMicrovm(vm.id, { last_active_at: new Date().toISOString() });
    return {
      exitCode: Number((res as any)?.exitCode ?? -1),
      stdout: String((res as any)?.stdout ?? ""),
      stderr: String((res as any)?.stderr ?? ""),
      durationMs: Date.now() - started,
    };
  });

  app.get("/microvms", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const vms = await repo.listMicrovms(ctx.workspaceId);
    const hubNames = await runnerNames(ctx.workspaceId);
    return vms.map((vm) => vmOut(vm, hubNames));
  });

  app.post("/microvms/:identifier/shutdown", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { identifier } = req.params as { identifier: string };
    const q = req.query as { archive?: string };
    const vm = await repo.getMicrovm(ctx.workspaceId, identifier);
    if (!vm) return reply.code(404).send({ error: "not found" });
    const runner = hub.listOnline(ctx.workspaceId).find((r) => r.runnerId === vm.runner_id);
    if (!runner) return reply.code(409).send({ error: "runner is offline" });
    await hub.sendToRunner(
      runner,
      {
        type: "vmShutdown",
        identifier,
        archive: q.archive === "1",
        archiveAfterDays: DEFAULT_ARCHIVE_DAYS,
      },
      { reply: false },
    );
    await repo.touchMicrovm(vm.id, {
      status: q.archive === "1" ? "archived" : "idle-stopped",
      archived_at: q.archive === "1" ? new Date().toISOString() : null,
    });
    const patched = await repo.getMicrovm(ctx.workspaceId, identifier);
    return vmOut(patched ?? vm, new Map([[runner.runnerId, runner.name]]));
  });

  // --- terminal / vscode relay (WS bridging caller <-> runner <-> vsock) ----
  app.get("/microvms/:identifier/stream", { websocket: true }, (socket, req) => {
    const url = new URL(req.url, "http://internal");
    const identifier = (req.params as { identifier: string }).identifier;
    const mode = url.searchParams.get("mode") === "vscode" ? "vscode" : "terminal";
    const wsKey = url.searchParams.get("workspace") ?? "";
    void (async () => {
      // Caller must be workspace-authenticated: the Gateway already resolved
      // session/API-key and forwarded x-twodb-workspace-id on the upgrade.
      const wsId = req.headers["x-twodb-workspace-id"] as string | undefined;
      if (!wsId) {
        socket.close(4401, "unauthorized");
        return;
      }
      const vm = await repo.getMicrovm(wsId, identifier).catch(() => undefined);
      if (!vm) {
        socket.close(4404, "microvm not found");
        return;
      }
      const runner = hub.listOnline(wsId).find((r) => r.runnerId === vm.runner_id);
      if (!runner) {
        socket.close(409, "runner offline");
        return;
      }
      const callId = newId();
      // Ask the runner for a vmStream relay; runner replies, then pipes raw
      // bytes as {type:"vmData", callId, data} frames; we send {type:"vmWrite"}.
      const ack = await hub
        .sendToRunner(
          runner,
          {
            type: "vmStream",
            callId,
            identifier,
            mode,
          },
          { timeoutMs: 15_000 },
        )
        .catch(() => null);
      if (!ack || ack.error) {
        socket.close(1011, String((ack as any)?.error ?? "stream failed to start"));
        return;
      }
      const unsub = hub.subscribe(callId, (frame) => {
        if (frame.type === "vmData" && socket.readyState === socket.OPEN) {
          socket.send(frame.data as string);
        } else if (frame.type === "vmClosed") {
          socket.close();
        }
      });
      socket.on("message", (raw: unknown) => {
        if (socket.readyState === socket.OPEN) {
          void hub.sendToRunner(runner, { type: "vmWrite", callId, data: String(raw) }, { reply: false });
        }
      });
      socket.on("close", () => {
        unsub();
        void hub.sendToRunner(runner, { type: "vmClose", callId, identifier }, { reply: false });
      });
    })();
  });

  // --- Host terminal / code-server relay (WS bridging caller <-> runner PTY) --
  // Same shape as the microvm relay but for a host runner session: the runner
  // spawns `command` under a PTY (tmux attach, or code-server) and streams
  // base64 termData frames. Query: ?runner=<name>&command=<shell>&cwd=<dir>.
  app.get("/runners/:name/term", { websocket: true }, (socket, req) => {
    const url = new URL(req.url, "http://internal");
    const name = (req.params as { name: string }).name;
    const command = url.searchParams.get("command") ?? "exec $SHELL";
    const cwd = url.searchParams.get("cwd") ?? "";
    void (async () => {
      const wsId = req.headers["x-twodb-workspace-id"] as string | undefined;
      if (!wsId) {
        socket.close(4401, "unauthorized");
        return;
      }
      const runner = hub.listOnline(wsId).find((r) => r.name === name);
      if (!runner) {
        socket.close(4409, "runner offline");
        return;
      }
      const callId = url.searchParams.get("callId") ?? newId();
      const cols = Number(url.searchParams.get("cols") ?? 0);
      const rows = Number(url.searchParams.get("rows") ?? 0);
      const ack = await hub.sendToRunner(runner, { type: "termOpen", callId, command, cwd, cols, rows }, { timeoutMs: 15_000 }).catch(() => null);
      if (!ack || ack.error) {
        socket.close(1011, String((ack as any)?.error ?? "term failed to start"));
        return;
      }
      const unsub = hub.subscribe(callId, (frame) => {
        if (frame.type === "termData" && socket.readyState === socket.OPEN) {
          socket.send(frame.data as string); // already base64
        } else if (frame.type === "termClosed") {
          socket.close();
        }
      });
      socket.on("message", (raw: unknown) => {
        const str = String(raw);
        if (socket.readyState === socket.OPEN) {
          if (str.startsWith("{")) {
            try {
              const m = JSON.parse(str) as { type?: string; cols?: number; rows?: number };
              if (m.type === "termResize") {
                void hub.sendToRunner(runner, { type: "termResize", callId, cols: m.cols, rows: m.rows }, { reply: false });
                return;
              }
            } catch {
              /* fall through */
            }
          }
          void hub.sendToRunner(runner, { type: "termWrite", callId, data: str }, { reply: false });
        }
      });
      socket.on("close", () => {
        unsub();
        void hub.sendToRunner(runner, { type: "termClose", callId }, { reply: false });
      });
    })();
  });

  // --- WebSocket tunnel to a localhost port on a runner (code-server workbench)
  app.get("/runners/:name/proxy-ws", { websocket: true }, (socket, req) => {
    const url = new URL(req.url, "http://internal");
    void (async () => {
      const wsId = req.headers["x-twodb-workspace-id"] as string | undefined;
      if (!wsId) return socket.close(4401, "unauthorized");
      const name = (req.params as { name: string }).name;
      const port = Number(url.searchParams.get("port") ?? 0);
      const path = url.searchParams.get("path") ?? "/";
      const runner = hub.listOnline(wsId).find((r) => r.name === name);
      if (!runner || !port) return socket.close(4409, "runner offline");
      const callId = newId();
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers[k] = v;
      const ack = await hub.sendToRunner(runner, { type: "proxyWsOpen", callId, port, path, headers }, { timeoutMs: 15_000 }).catch(() => null);
      if (!ack || ack.error) return socket.close(1011, String((ack as any)?.error ?? "ws proxy failed"));
      const unsub = hub.subscribe(callId, (frame) => {
        if (frame.type === "proxyWsData" && socket.readyState === socket.OPEN) {
          socket.send(frame.dataBase64 as string);
        } else if (frame.type === "proxyWsClose") {
          socket.close();
        }
      });
      socket.on("message", (raw: unknown) => {
        if (socket.readyState === socket.OPEN) {
          void hub.sendToRunner(runner, { type: "proxyWsWrite", callId, dataBase64: String(raw) }, { reply: false });
        }
      });
      socket.on("close", () => {
        unsub();
        void hub.sendToRunner(runner, { type: "proxyWsClose", callId }, { reply: false });
      });
    })();
  });

  // --- Buffered HTTP proxy to a localhost port on a runner (code-server) -----
  // Drives the runner's proxyHttp over the WS bridge; collects the streamed
  // response frames into one reply. Used by artisan's editor.
  app.post("/runners/:name/proxy-http", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { name } = req.params as { name: string };
    const body = (req.body ?? {}) as { port?: number; method?: string; path?: string; headers?: Record<string, string>; bodyBase64?: string };
    const runner = hub.listOnline(ctx.workspaceId).find((r) => r.name === name);
    if (!runner) return reply.code(409).send({ error: "runner offline" });
    const callId = newId();
    const chunks: Buffer[] = [];
    let status = 502;
    let resHeaders: Record<string, string> = {};
    let done = false;
    const unsub = hub.subscribe(callId, (frame) => {
      if (frame.type === "proxyHttpResponse") {
        status = Number(frame.status) || 502;
        const raw = (frame.headers as Record<string, string>) ?? {};
        // normalize to lowercase (Go canonicalizes to Content-Type)
        resHeaders = {};
        for (const [k, v] of Object.entries(raw)) resHeaders[k.toLowerCase()] = v;
      } else if (frame.type === "proxyHttpChunk") {
        chunks.push(Buffer.from(String(frame.dataBase64 ?? ""), "base64"));
      } else if (frame.type === "proxyHttpEnd") {
        done = true;
      }
    });
    const ack = await hub
      .sendToRunner(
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
        { timeoutMs: 60_000 },
      )
      .catch(() => null);
    if (!ack || ack.error) {
      unsub();
      return reply.code(502).send({ error: String((ack as any)?.error ?? "proxy failed") });
    }
    // wait for the stream to finish (bounded)
    const start = Date.now();
    while (!done && Date.now() - start < 55_000) {
      await new Promise((r) => setTimeout(r, 50));
    }
    unsub();
    reply.type(resHeaders["content-type"] ?? "application/octet-stream");
    return reply.code(status).send(Buffer.concat(chunks));
  });

  // --- S3 (stubbed) -----------------------------------------------------------
  // Runners ship /app zips over their WS (vmArchive frames, handled in
  // ws/archive-store.ts). Callers can download one for inspection:
  app.get("/vm-archive/:identifier", async (req, reply) => {
    const ctx = requireCtx(req, reply);
    if (!ctx) return reply;
    const { identifier } = req.params as { identifier: string };
    const zip = await readLatestArchive(archiveStorage, identifier);
    if (!zip) return reply.code(404).send({ error: "no archive" });
    reply.type("application/zip");
    return reply.send(zip);
  });

  app.get("/healthz", async () => ({ ok: true }));

  // --- webapp: the bundled SPA (apps/dispatch/webapp/dist), served outside /api
  await registerWebapp(app, { distDir: webappDist(import.meta.dirname) });

  return app;
}
