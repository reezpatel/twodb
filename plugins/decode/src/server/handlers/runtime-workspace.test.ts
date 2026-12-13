import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { SessionRow } from "../domain/rows.js";
import { DecodeRepository, type DecodeRepositoryService } from "../repository.js";
import { DecodeRuntime, type DecodeRuntimeService } from "../runtime/services.js";
import { runtimeWorkspaceHandlers } from "./runtime-workspace.js";

const session = {
  id: "session-1",
  workspace_id: "w1",
  space_id: "default",
  runner: "runner-a",
  directory: "/workspace/project",
} as SessionRow;

const job = (over: Record<string, unknown> = {}) => ({
  id: "job-1",
  runnerId: "runner-a",
  resourceId: "session-1",
  command: "pnpm test",
  status: "running" as const,
  exitCode: null,
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: null,
  ...over,
});

interface Harness {
  jobs: Map<string, ReturnType<typeof job>>;
  terminated: string[];
  created: Array<{ command: string; cwd: string; resourceId?: string }>;
}

function run(method: string, payload: Record<string, unknown>, harness: Harness) {
  const repo = { getSession: () => Effect.succeed(session) } as unknown as DecodeRepositoryService;
  const dispatch = {
    getJob: (id: string) => {
      const found = harness.jobs.get(id);
      if (!found) return Promise.reject(Object.assign(new Error("Job not found"), { code: "job_not_found" }));
      return Promise.resolve(found);
    },
    jobLogs: () =>
      Promise.resolve({
        lines: [
          { seq: 2, stream: "stdout", line: "second" },
          { seq: 1, stream: "stdout", line: "first" },
        ],
      }),
    terminateJob: (id: string) => {
      harness.terminated.push(id);
      return Promise.resolve();
    },
    createJob: (runner: string, command: string, cwd: string, resourceId?: string) => {
      harness.created.push({ command, cwd, resourceId });
      return Promise.resolve(job({ id: "job-2", command, status: "running" }));
    },
  };
  const rt = { repo, clientsFor: () => ({ dispatch }) } as unknown as DecodeRuntimeService;
  const invocation = {
    actor: { kind: "user", userId: "u1", workspaceId: "w1", spaceFilter: { kind: "selected", ids: ["default"] } },
  } as never;
  const handler = runtimeWorkspaceHandlers[method]!;
  const effect = handler(payload) as Effect.Effect<unknown, unknown, CurrentInvocation | DecodeRepository | DecodeRuntime>;
  return Effect.runPromise(effect.pipe(Effect.provideService(CurrentInvocation, invocation), Effect.provideService(DecodeRepository, repo), Effect.provideService(DecodeRuntime, rt)));
}

const harnessWith = (over: Record<string, unknown> = {}): Harness => ({ jobs: new Map([["job-1", job(over)]]), terminated: [], created: [] });

test("jobs.get returns the job of this session", async () => {
  const result = (await run("sessions.jobs.get", { id: "session-1", jobId: "job-1" }, harnessWith())) as { job: { id: string; command: string } };
  assert.equal(result.job.id, "job-1");
  assert.equal(result.job.command, "pnpm test");
});

test("jobs.* refuse a job belonging to another session", async () => {
  const harness = harnessWith({ resourceId: "session-other" });
  await assert.rejects(() => run("sessions.jobs.get", { id: "session-1", jobId: "job-1" }, harness), /not found/);
  await assert.rejects(() => run("sessions.jobs.logs", { id: "session-1", jobId: "job-1" }, harness), /not found/);
  await assert.rejects(() => run("sessions.jobs.terminate", { id: "session-1", jobId: "job-1" }, harness), /not found/);
  await assert.rejects(() => run("sessions.jobs.resend", { id: "session-1", jobId: "job-1" }, harness), /not found/);
  assert.deepEqual(harness.terminated, []);
  assert.deepEqual(harness.created, []);
});

test("jobs.logs returns the output of this session's job", async () => {
  const result = (await run("sessions.jobs.logs", { id: "session-1", jobId: "job-1" }, harnessWith())) as { lines: Array<{ line: string }> };
  assert.deepEqual(
    result.lines.map((l) => l.line),
    ["second", "first"],
  );
});

test("jobs.terminate signals a running job and reports it terminated", async () => {
  const harness = harnessWith();
  const result = (await run("sessions.jobs.terminate", { id: "session-1", jobId: "job-1" }, harness)) as { ok: boolean; job: { status: string } };
  assert.equal(result.ok, true);
  assert.equal(result.job.status, "terminated");
  assert.deepEqual(harness.terminated, ["job-1"]);
});

test("jobs.terminate does not signal a job that already finished", async () => {
  const harness = harnessWith({ status: "completed", exitCode: 0, endedAt: "2026-01-01T00:01:00.000Z" });
  const result = (await run("sessions.jobs.terminate", { id: "session-1", jobId: "job-1" }, harness)) as { ok: boolean; error?: string };
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /not running/);
  assert.deepEqual(harness.terminated, []);
});

test("jobs.resend starts a clone with the same command, cwd and session stamp", async () => {
  const harness = harnessWith({ status: "completed", exitCode: 0 });
  const result = (await run("sessions.jobs.resend", { id: "session-1", jobId: "job-1" }, harness)) as { job: { id: string; command: string } };
  assert.equal(result.job.id, "job-2");
  assert.equal(result.job.command, "pnpm test");
  assert.deepEqual(harness.created, [{ command: "pnpm test", cwd: "/workspace/project", resourceId: "session-1" }]);
});

