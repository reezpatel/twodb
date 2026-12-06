import { Effect } from "effect";
import { HostError, PluginDatabase } from "@twodb/plugin-sdk/server";
import { dbError } from "../errors.js";
import { ulid } from "ulid";
import type { AgentRow } from "../domain/rows.js";
import type { CollabRunRow, CollabRunState, CollabTaskRow, RunPayload } from "./types.js";
import { TASK_IDLE_MS } from "./types.js";

/** Collaborator tasks/runs (ported from apps/artisan collab/repo.ts to Effect SQL). Workspace ids are always explicit. */
const newId = (): string => ulid().toLowerCase();
const now = (): string => new Date().toISOString();

export const makeCollabRepo = Effect.gen(function* () {
  const sql = yield* PluginDatabase;
  const run = <A, E>(operation: string, effect: Effect.Effect<A, E, never>): Effect.Effect<A, HostError> =>
    effect.pipe(Effect.mapError((error) => (error instanceof HostError ? error : dbError(operation))));
  const first = <T>(rows: readonly T[]): T | undefined => rows[0];

  // -- tasks ----------------------------------------------------------------------------------------------
  const getTask = (id: string) => run("read task", Effect.map(sql<CollabTaskRow>`select * from collab_task where id = ${id}`, first));

  /** The agent's open (not completed, not idle) task in a channel. */
  const openTask = (workspaceId: string, channelId: string, agentId: string) =>
    run(
      "read open task",
      Effect.map(
        sql<CollabTaskRow>`select * from collab_task where workspace_id = ${workspaceId} and channel_id = ${channelId} and agent_id = ${agentId}
          and status = 'open' and updated_at > ${new Date(Date.now() - TASK_IDLE_MS).toISOString()} order by created_at desc limit 1`,
        first,
      ),
    );

  const lastWorkNote = (workspaceId: string, channelId: string, agentId: string) =>
    run(
      "read work note",
      Effect.map(
        sql<{ work_note: string | null }>`select work_note from collab_task where workspace_id = ${workspaceId} and channel_id = ${channelId}
          and agent_id = ${agentId} and work_note is not null order by updated_at desc limit 1`,
        (rows) => rows[0]?.work_note ?? null,
      ),
    );

  const createTask = (input: { workspaceId: string; channelId: string; agentId: string; botId: string }) =>
    run(
      "create task",
      Effect.gen(function* () {
        const ts = now();
        const rows = yield* sql<CollabTaskRow>`insert into collab_task (id, workspace_id, channel_id, agent_id, bot_id, epoch, status, created_at, updated_at)
          values (${newId()}, ${input.workspaceId}, ${input.channelId}, ${input.agentId}, ${input.botId}, 0, 'open', ${ts}, ${ts}) returning *`;
        return rows[0]!;
      }),
    );

  const patchTask = (id: string, patch: Partial<Pick<CollabTaskRow, "session_id" | "work_note" | "epoch" | "status">>) =>
    run("update task", Effect.asVoid(sql`update collab_task set ${sql.update({ ...patch, updated_at: now() })} where id = ${id}`));

  // -- runs -----------------------------------------------------------------------------------------------
  /** Idempotent on event_id: returns false (and changes nothing) when the event was already received. */
  const insertRun = (p: RunPayload) =>
    run(
      "insert run",
      Effect.map(
        sql`insert into collab_run (run_id, event_id, task_id, workspace_id, agent_id, bot_id, channel_id, epoch, state, payload_json,
            trigger_message_id, since_message_id, status_message_id, deadline_at, created_at)
          values (${p.runId}, ${p.eventId}, ${p.taskId}, ${p.workspaceId}, ${p.agentId}, ${p.botId}, ${p.channelId}, ${p.epoch}, 'queued',
            ${JSON.stringify(p)}, ${p.trigger.messageId}, ${p.sinceMessageId}, ${p.statusMessageId}, ${p.deadlineAt}, ${now()})
          on conflict (event_id) do nothing returning run_id`,
        (rows) => rows.length > 0,
      ),
    );

  const getRun = (runId: string) => run("read run", Effect.map(sql<CollabRunRow>`select * from collab_run where run_id = ${runId}`, first));
  const getRunByEvent = (eventId: string) => run("read run", Effect.map(sql<CollabRunRow>`select * from collab_run where event_id = ${eventId}`, first));

  const patchRun = (runId: string, patch: Partial<Omit<CollabRunRow, "run_id">>) =>
    run("update run", Effect.asVoid(sql`update collab_run set ${sql.update(patch as Record<string, unknown>)} where run_id = ${runId}`));

  /** Move a run to `to` only if it is currently in one of `from` — makes cancel/start races safe. Returns whether it moved. */
  const transitionRun = (runId: string, from: CollabRunState[], to: CollabRunState, extra: Partial<CollabRunRow> = {}) =>
    run(
      "transition run",
      Effect.map(
        sql`update collab_run set ${sql.update({ state: to, ...extra } as Record<string, unknown>)} where run_id = ${runId} and ${sql.in("state", from)} returning run_id`,
        (rows) => rows.length > 0,
      ),
    );

  /** Queued runs on the task newer than `runId` (ulids sort by creation time). */
  const newerQueuedRuns = (taskId: string, runId: string) =>
    run("read runs", sql<CollabRunRow>`select * from collab_run where task_id = ${taskId} and state = 'queued' and run_id > ${runId}`);

  /** Runs folded into the next one: superseded after the task's last finished run. */
  const supersededSince = (taskId: string, runId: string) =>
    run(
      "read runs",
      sql<CollabRunRow>`select * from collab_run where task_id = ${taskId} and state = 'superseded' and run_id < ${runId}
        and run_id > coalesce((select max(run_id) from collab_run where task_id = ${taskId} and state = 'done' and run_id < ${runId}), '')
        order by run_id asc`,
    );

  /** The task's last run that already saw the conversation (what a resumed session only needs news since). */
  const previousSeenRun = (taskId: string) =>
    run(
      "read run",
      Effect.map(
        sql<CollabRunRow>`select * from collab_run where task_id = ${taskId} and state in ('done','failed','cancelled') order by run_id desc limit 1`,
        first,
      ),
    );

  /** Runs of this agent in the channel from `fromRunId` onward (what a rollback undoes), oldest first. */
  const runsFrom = (workspaceId: string, channelId: string, agentId: string, fromRunId: string) =>
    run(
      "read runs",
      sql<CollabRunRow>`select * from collab_run where workspace_id = ${workspaceId} and channel_id = ${channelId} and agent_id = ${agentId}
        and run_id >= ${fromRunId} and state <> 'rolled_back' order by run_id asc`,
    );

  const activeRunsForTask = (taskId: string) =>
    run("read runs", sql<CollabRunRow>`select * from collab_run where task_id = ${taskId} and state in ('queued','running')`);

  /** Reply ids sent by runs of this task (edit_reply may only touch these). */
  const replyIdsForTask = (taskId: string) =>
    run(
      "read replies",
      Effect.map(sql<{ reply_message_id: string | null }>`select reply_message_id from collab_run where task_id = ${taskId} and replied = 1`, (rows) =>
        rows.map((r) => r.reply_message_id ?? "").filter(Boolean),
      ),
    );

  /** After a process restart nothing is executing: every queued/running run is orphaned (never re-run — fail it visibly). */
  const orphanedRuns = () => run("read runs", sql<CollabRunRow>`select * from collab_run where state in ('queued','running')`);

  const listRuns = (workspaceId: string, channelId?: string, limit = 50) =>
    run(
      "list runs",
      sql<CollabRunRow>`select * from collab_run where workspace_id = ${workspaceId} ${channelId ? sql`and channel_id = ${channelId}` : sql``}
        order by run_id desc limit ${limit}`,
    );

  // -- session rewinding ------------------------------------------------------------------------------------
  /** Next message index of a thread (0 when empty). */
  const nextMessageIdx = (threadId: string) =>
    run(
      "read message idx",
      Effect.map(sql<{ m: number | null }>`select max(idx)::int as m from message where thread_id = ${threadId}`, (rows) =>
        rows[0]?.m === null || rows[0]?.m === undefined ? 0 : Number(rows[0].m) + 1,
      ),
    );

  /** Delete a thread's messages with idx >= `idx` (the rewind half of rollback). */
  const deleteMessagesFrom = (threadId: string, idx: number) =>
    run(
      "delete messages",
      Effect.map(sql`delete from message where thread_id = ${threadId} and idx >= ${idx} returning id`, (rows) => rows.length),
    );

  /** Every collaborator agent (boot-time bot sync into Toodle). */
  const listCollaboratorAgents = () => run("list collaborators", sql<AgentRow>`select * from agent where type = 'collaborator'`);

  return {
    listCollaboratorAgents,
    getTask,
    openTask,
    lastWorkNote,
    createTask,
    patchTask,
    insertRun,
    getRun,
    getRunByEvent,
    patchRun,
    transitionRun,
    newerQueuedRuns,
    supersededSince,
    previousSeenRun,
    runsFrom,
    activeRunsForTask,
    replyIdsForTask,
    orphanedRuns,
    listRuns,
    nextMessageIdx,
    deleteMessagesFrom,
  };
});

export type CollabRepoEffect = Effect.Effect.Success<typeof makeCollabRepo>;
