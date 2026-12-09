import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import { HostError, PluginDatabase, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";

export const now = () => new Date().toISOString();
export const newId = () => randomUUID().replaceAll("-", "");
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const generateRunnerKey = () => `twodbrun_${randomBytes(24).toString("hex")}`;
export const generateEnrollmentKey = () => `twodbenroll_${randomBytes(24).toString("hex")}`;
export const dbError = (operation: string) => new HostError({ code: "database_unavailable", message: `Dispatch could not ${operation}`, retryable: true });

const adjectives = ["amber", "brisk", "cobalt", "eager", "gentle", "ionic", "lively", "nimble", "rapid", "swift", "tidy", "vivid"];
const nouns = ["otter", "falcon", "cedar", "harbor", "quartz", "summit", "willow", "beacon", "ember", "forest", "glacier", "lagoon"];
export const friendlyName = () => `${adjectives[Math.floor(Math.random() * adjectives.length)]}-${nouns[Math.floor(Math.random() * nouns.length)]}`;

export interface RunnerRow {
  id: string;
  workspace_id: string;
  name: string;
  token_hash: string;
  meta_json: string;
  status: "online" | "offline";
  last_seen_at: string | null;
  created_at: string;
}
export interface JobRow {
  id: string;
  workspace_id: string;
  runner_id: string;
  resource_id: string | null;
  command: string;
  status: "running" | "completed" | "failed" | "terminated";
  exit_code: number | null;
  started_at: string;
  ended_at: string | null;
}
export interface EnrollmentRow {
  id: string;
  workspace_id: string;
  name: string;
  token_hash: string;
  enroll_count: number;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export class DispatchRepository extends Context.Tag("@twodb/dispatch/Repository")<
  DispatchRepository,
  {
    runnerByName(workspaceId: string, name: string): Effect.Effect<RunnerRow | undefined, HostError>;
    runnerById(workspaceId: string, id: string): Effect.Effect<RunnerRow | undefined, HostError>;
    runnerByKey(key: string): Effect.Effect<RunnerRow | undefined, HostError>;
    listRunners(workspaceId: string): Effect.Effect<ReadonlyArray<RunnerRow>, HostError>;
    createRunner(input: { workspaceId: string; name?: string; meta?: Record<string, unknown> }): Effect.Effect<{ runner: RunnerRow; key: string }, HostError>;
    updateRunner(id: string, patch: Partial<Pick<RunnerRow, "name" | "status" | "last_seen_at" | "meta_json">>): Effect.Effect<void, HostError>;
    deleteRunner(workspaceId: string, name: string): Effect.Effect<boolean, HostError>;
    enrollmentByKey(key: string): Effect.Effect<EnrollmentRow | undefined, HostError>;
    listEnrollment(workspaceId: string): Effect.Effect<ReadonlyArray<EnrollmentRow>, HostError>;
    createEnrollment(workspaceId: string, name?: string, expiresInDays?: number): Effect.Effect<{ token: EnrollmentRow; key: string }, HostError>;
    enrollmentUsed(id: string): Effect.Effect<void, HostError>;
    deleteEnrollment(workspaceId: string, id: string): Effect.Effect<boolean, HostError>;
    createJob(workspaceId: string, runnerId: string, command: string, resourceId: string | null): Effect.Effect<JobRow, HostError>;
    getJob(workspaceId: string, id: string): Effect.Effect<JobRow | undefined, HostError>;
    listJobs(
      workspaceId: string,
      filter: { runnerId?: string; resourceId?: string; status?: string; limit: number },
    ): Effect.Effect<ReadonlyArray<JobRow>, HostError>;
    finishJob(workspaceId: string, runnerId: string, id: string, status: JobRow["status"], exitCode: number | null): Effect.Effect<void, HostError>;
    appendJobLog(workspaceId: string, runnerId: string, id: string, seq: number, stream: string, line: string): Effect.Effect<void, HostError>;
    jobLogs(
      workspaceId: string,
      id: string,
      afterSeq: number,
      lines: number,
    ): Effect.Effect<ReadonlyArray<{ seq: number; stream: string; line: string }>, HostError>;
    appendExecLog(input: {
      workspaceId: string;
      runnerId: string;
      resourceId: string | null;
      command: string;
      stream: string;
      chunk: string;
    }): Effect.Effect<void, HostError>;
    appendCallEvent(workspaceId: string, runnerId: string, callId: string, frame: Record<string, unknown>): Effect.Effect<void, HostError>;
    createCall(workspaceId: string, runnerId: string, callId: string): Effect.Effect<void, HostError>;
    failRunnerCalls(runnerId: string): Effect.Effect<ReadonlyArray<{ id: string }>, HostError>;
    callEvents(workspaceId: string, callId: string, afterSeq: number): Effect.Effect<ReadonlyArray<Record<string, unknown>>, HostError>;
    prune(retentionDays: number): Effect.Effect<void, HostError>;
  }
>() {}

const optional = <T>(rows: readonly T[]) => rows[0];
const query = <A>(sql: SqlClient, operation: string, fn: (sql: SqlClient) => Effect.Effect<A, unknown, never>): Effect.Effect<A, HostError> =>
  fn(sql).pipe(Effect.mapError(() => dbError(operation)));

export const DispatchRepositoryLive = Layer.effect(
  DispatchRepository,
  Effect.map(PluginDatabase, (sql) => ({
    runnerByName: (workspaceId, name) =>
      query(sql, "read runner", (sql) =>
        Effect.map(sql<RunnerRow>`select * from runner where workspace_id = ${workspaceId} and name = ${name}`, optional<RunnerRow>),
      ),
    runnerById: (workspaceId, id) =>
      query(sql, "read runner", (sql) =>
        Effect.map(sql<RunnerRow>`select * from runner where workspace_id = ${workspaceId} and id = ${id}`, optional<RunnerRow>),
      ),
    runnerByKey: (key) =>
      query(sql, "authenticate runner", (sql) => Effect.map(sql<RunnerRow>`select * from runner where token_hash = ${sha256(key)}`, optional<RunnerRow>)),
    listRunners: (workspaceId) =>
      query(sql, "list runners", (sql) => sql<RunnerRow>`select * from runner where workspace_id = ${workspaceId} order by created_at`),
    createRunner: (input) =>
      query(sql, "create runner", (sql) =>
        Effect.gen(function* () {
          const key = generateRunnerKey();
          const id = newId();
          const rows = yield* sql<RunnerRow>`insert into runner (id, workspace_id, name, token_hash, meta_json, status, created_at)
      values (${id}, ${input.workspaceId}, ${input.name || friendlyName()}, ${sha256(key)}, ${JSON.stringify(input.meta ?? {})}, 'offline', ${now()}) returning *`;
          return { runner: rows[0]!, key };
        }),
      ),
    updateRunner: (id, patch) =>
      query(sql, "update runner", (sql) => Effect.map(sql`update runner set ${sql.update(patch)} where id = ${id}`, () => undefined)),
    deleteRunner: (workspaceId, name) =>
      query(sql, "delete runner", (sql) =>
        Effect.map(sql`delete from runner where workspace_id = ${workspaceId} and name = ${name} returning id`, (rows) => rows.length > 0),
      ),
    enrollmentByKey: (key) =>
      query(sql, "authenticate enrollment", (sql) =>
        Effect.map(
          sql<EnrollmentRow>`select * from enrollment_token where token_hash = ${sha256(key)} and (expires_at is null or expires_at > ${now()})`,
          optional<EnrollmentRow>,
        ),
      ),
    listEnrollment: (workspaceId) =>
      query(sql, "list enrollment tokens", (sql) => sql<EnrollmentRow>`select * from enrollment_token where workspace_id = ${workspaceId} order by created_at`),
    createEnrollment: (workspaceId, name, days) =>
      query(sql, "create enrollment token", (sql) =>
        Effect.gen(function* () {
          const key = generateEnrollmentKey();
          const rows = yield* sql<EnrollmentRow>`insert into enrollment_token (id, workspace_id, name, token_hash, expires_at, created_at)
      values (${newId()}, ${workspaceId}, ${name || `enroll-${newId().slice(-4)}`}, ${sha256(key)}, ${days ? new Date(Date.now() + days * 86_400_000).toISOString() : null}, ${now()}) returning *`;
          return { token: rows[0]!, key };
        }),
      ),
    enrollmentUsed: (id) =>
      query(sql, "record enrollment", (sql) =>
        Effect.map(sql`update enrollment_token set enroll_count = enroll_count + 1, last_used_at = ${now()} where id = ${id}`, () => undefined),
      ),
    deleteEnrollment: (workspaceId, id) =>
      query(sql, "delete enrollment token", (sql) =>
        Effect.map(sql`delete from enrollment_token where workspace_id = ${workspaceId} and id = ${id} returning id`, (rows) => rows.length > 0),
      ),
    createJob: (workspaceId, runnerId, command, resourceId) =>
      query(sql, "create job", (sql) =>
        Effect.map(
          sql<JobRow>`insert into job (id, workspace_id, runner_id, resource_id, command, started_at) values (${newId()}, ${workspaceId}, ${runnerId}, ${resourceId}, ${command}, ${now()}) returning *`,
          (rows) => rows[0]!,
        ),
      ),
    getJob: (workspaceId, id) =>
      query(sql, "read job", (sql) => Effect.map(sql<JobRow>`select * from job where workspace_id = ${workspaceId} and id = ${id}`, optional<JobRow>)),
    listJobs: (workspaceId, filter) =>
      query(
        sql,
        "list jobs",
        (sql) => sql<JobRow>`select * from job where workspace_id = ${workspaceId}
    ${filter.runnerId ? sql`and runner_id = ${filter.runnerId}` : sql``}
    ${filter.resourceId ? sql`and resource_id = ${filter.resourceId}` : sql``}
    ${filter.status ? sql`and status = ${filter.status}` : sql``}
    order by started_at desc limit ${filter.limit}`,
      ),
    finishJob: (workspaceId, runnerId, id, status, exitCode) =>
      query(sql, "finish job", (sql) =>
        Effect.map(
          sql`update job set status = ${status}, exit_code = ${exitCode}, ended_at = ${now()} where id = ${id} and workspace_id = ${workspaceId} and runner_id = ${runnerId}`,
          () => undefined,
        ),
      ),
    appendJobLog: (workspaceId, runnerId, id, seq, stream, line) =>
      query(sql, "append job log", (sql) =>
        Effect.map(
          sql`insert into job_log (job_id, seq, stream, line, at) select id, ${seq}, ${stream}, ${line}, ${now()} from job where id = ${id} and workspace_id = ${workspaceId} and runner_id = ${runnerId} on conflict (job_id, seq) do nothing`,
          () => undefined,
        ),
      ),
    jobLogs: (workspaceId, id, afterSeq, lines) =>
      query(sql, "read job logs", (sql) =>
        Effect.map(
          sql<{
            seq: number | string;
            stream: string;
            line: string;
          }>`select l.seq, l.stream, l.line from job_log l join job j on j.id = l.job_id where j.workspace_id = ${workspaceId} and l.job_id = ${id} and l.seq > ${afterSeq} order by l.seq desc limit ${lines}`,
          (rows) => [...rows].reverse().map((row) => ({ ...row, seq: Number(row.seq) })),
        ),
      ),
    appendExecLog: (input) =>
      query(sql, "append execution audit", (sql) =>
        Effect.map(
          sql`insert into exec_log (id, workspace_id, runner_id, resource_id, command, stream, chunk, at) values (${newId()}, ${input.workspaceId}, ${input.runnerId}, ${input.resourceId}, ${input.command}, ${input.stream}, ${input.chunk}, ${now()})`,
          () => undefined,
        ),
      ),
    createCall: (workspaceId, runnerId, callId) =>
      query(sql, "create streamed call", (sql) =>
        Effect.map(
          sql`insert into call_session (id, workspace_id, runner_id, created_at) values (${callId}, ${workspaceId}, ${runnerId}, ${now()})`,
          () => undefined,
        ),
      ),
    failRunnerCalls: (runnerId) =>
      query(sql, "end disconnected runner calls", (sql) =>
        Effect.gen(function* () {
          const rows = yield* sql<{
            id: string;
            workspace_id: string;
          }>`update call_session set status = 'failed', ended_at = ${now()} where runner_id = ${runnerId} and status = 'running' returning id, workspace_id`;
          for (const row of rows) {
            const existing = yield* sql<{ seq: string }>`select seq from call_event where call_id = ${row.id} order by seq desc limit 1`;
            const seq = Number(existing[0]?.seq ?? 0) + 1;
            yield* sql`insert into call_event (call_id, workspace_id, seq, kind, stream, chunk, exit_code, error, at)
              values (${row.id}, ${row.workspace_id}, ${seq}, 'done', 'stdout', '', null, 'Runner disconnected', ${now()}) on conflict (call_id, seq) do nothing`;
          }
          return rows.map((row) => ({ id: row.id }));
        }),
      ),
    appendCallEvent: (workspaceId, runnerId, callId, frame) =>
      query(sql, "append call event", (sql) =>
        Effect.map(
          sql`with owner as (
            update call_session set status = ${frame.type === "done" ? "completed" : "running"}, ended_at = ${frame.type === "done" ? now() : null}
            where id = ${callId} and workspace_id = ${workspaceId} and runner_id = ${runnerId} and status = 'running'
            returning id
          ), next as (
            select owner.id, coalesce(max(e.seq), 0) + 1 as seq from owner left join call_event e on e.call_id = owner.id group by owner.id
          )
          insert into call_event (call_id, workspace_id, seq, kind, stream, chunk, exit_code, error, at)
          select id, ${workspaceId}, seq, ${String(frame.type)}, ${typeof frame.stream === "string" ? frame.stream : null}, ${typeof frame.chunk === "string" ? frame.chunk : null}, ${typeof frame.exitCode === "number" ? frame.exitCode : null}, ${typeof frame.error === "string" ? frame.error : null}, ${now()} from next`,
          () => undefined,
        ),
      ),
    callEvents: (workspaceId, callId, afterSeq) =>
      query(sql, "read call events", (sql) =>
        Effect.map(
          sql<any>`select * from call_event where workspace_id = ${workspaceId} and call_id = ${callId} and seq > ${afterSeq} order by seq limit 1000`,
          (rows) =>
            rows.map((row) => ({
              seq: Number(row.seq),
              type: row.kind,
              callId,
              stream: row.stream,
              chunk: row.chunk,
              exitCode: row.exit_code,
              error: row.error,
            })),
        ),
      ),
    prune: (retentionDays) =>
      query(sql, "prune old activity", (sql) =>
        Effect.gen(function* () {
          const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
          yield* sql`delete from job where status <> 'running' and ended_at < ${cutoff}`;
          yield* sql`delete from call_event where at < ${cutoff}`;
          yield* sql`delete from call_session where status <> 'running' and ended_at < ${cutoff}`;
          yield* sql`delete from exec_log where at < ${cutoff}`;
        }),
      ),
  })),
);
