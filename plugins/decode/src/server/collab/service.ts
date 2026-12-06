import { ulid } from "ulid";
import type { DecodeRuntimeLog } from "./log.js";
import type { PromiseRepo } from "../runtime/repo.js";
import { abortSession, runAgentLoop, type RunDeps } from "../runtime/agent-loop.js";
import { restoreSnapshot, snapshotDirectory } from "../runtime/checkpoints.js";
import type { ToodleClient } from "../clients/toodle.js";
import type { AgentRow } from "../domain/rows.js";
import type { CollabRepoEffect } from "./repo.js";
import { buildFrame, collabSystemPrompt } from "./frame.js";
import { statusContent, type StatusState } from "./status.js";
import { collabTools, type RunState } from "./tools.js";
import { BUTTON_CANCEL, BUTTON_ROLLBACK, RUN_DEADLINE_MS, type CollabEvent, type CollabTaskRow, type RunPayload } from "./types.js";
import { Effect } from "effect";
import { runEffect } from "../runtime/repo.js";

type Promisified<T> = { [K in keyof T]: T[K] extends (...args: infer A) => Effect.Effect<infer R, any, any> ? (...args: A) => Promise<R> : T[K] };
export type PromiseCollabRepo = Promisified<CollabRepoEffect>;

export function promiseCollabRepo(repo: CollabRepoEffect): PromiseCollabRepo {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(repo))
    out[key] = (...args: unknown[]) => runEffect((value as (...a: unknown[]) => Effect.Effect<unknown, unknown, never>)(...args));
  return out as PromiseCollabRepo;
}

export interface CollabServiceDeps {
  repo: PromiseRepo;
  collab: PromiseCollabRepo;
  /** Background `RunDeps` for a workspace (plugin-signed invocation per call). */
  depsFor(workspaceId: string, spaceId?: string): RunDeps;
  /** Toodle bridge client acting as this plugin in the workspace. */
  toodleFor(workspaceId: string): ToodleClient;
  log: DecodeRuntimeLog;
  /** Injectable for tests; defaults to the real agent loop. */
  runLoop?: typeof runAgentLoop;
  /** Injectable for tests (progress edits are throttled to this interval). */
  progressEveryMs?: number;
}

export const runnable = (a: Pick<AgentRow, "type" | "runner" | "directory">) => a.type === "collaborator" && Boolean(a.runner && a.directory);

export interface ReceiveResult {
  ok: true;
  duplicate?: boolean;
  ignored?: string;
  runId?: string;
}

export function createCollabService(d: CollabServiceDeps) {
  const { collab } = d;
  const runLoop = d.runLoop ?? runAgentLoop;

  // In-process bookkeeping for runs executing right now. Runs are never resumed after a restart (see recover()).
  const active = new Map<string, { sessionId: string }>();
  const cancelRequested = new Set<string>();
  const timedOut = new Set<string>();

  // One run at a time per task; later runs wait their turn.
  const chains = new Map<string, Promise<unknown>>();
  function withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    const prev = chains.get(taskId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    chains.set(taskId, tail);
    void tail.then(() => {
      if (chains.get(taskId) === tail) chains.delete(taskId);
    });
    return run;
  }

  const iso = () => new Date().toISOString();

  /** Best-effort in-place update of the run's status line (Working… + Stop → Finished / Stopped / failed + Rollback). */
  async function setStatus(p: RunPayload, state: StatusState, detail?: string) {
    try {
      const c = statusContent(p.runId, state, detail);
      await d.toodleFor(p.workspaceId).edit({ botId: p.botId, id: p.statusMessageId, text: c.text, blocks: c.blocks });
    } catch (err) {
      d.log.warn({ err, runId: p.runId }, "collab: status edit failed");
    }
  }

  async function postStatus(p: RunPayload) {
    try {
      const c = statusContent(p.runId, "working");
      await d.toodleFor(p.workspaceId).post({ botId: p.botId, channelId: p.channelId, id: p.statusMessageId, text: c.text, blocks: c.blocks });
    } catch (err) {
      d.log.warn({ err, runId: p.runId }, "collab: status post failed");
    }
  }

  /** A message the harness writes itself on failure, so the person is never left in silence (a new message → notifies them). */
  async function systemReply(p: RunPayload, text: string) {
    const run = await collab.getRun(p.runId);
    if (run?.replied) return;
    const id = ulid();
    try {
      await d.toodleFor(p.workspaceId).post({ botId: p.botId, channelId: p.channelId, id, text });
      await collab.patchRun(p.runId, { replied: 1, reply_message_id: id });
    } catch (err) {
      d.log.warn({ err, runId: p.runId }, "collab: system reply failed");
    }
  }

  /** Rolled back (or a newer epoch exists): nothing of this run may reach the chat any more. */
  async function isStale(p: RunPayload): Promise<boolean> {
    const [run, task] = await Promise.all([collab.getRun(p.runId), collab.getTask(p.taskId)]);
    return run?.state === "rolled_back" || (task?.epoch ?? 0) > p.epoch;
  }

  // -- the run ------------------------------------------------------------------------------------------
  async function executeRun(p: RunPayload): Promise<void> {
    const row = await collab.getRun(p.runId);
    if (!row || row.state !== "queued") return; // cancelled, superseded, rolled back, or a replay of a finished run

    // Newer runs on this task already include this trigger in their snapshot: answer once, in the latest.
    if ((await collab.newerQueuedRuns(p.taskId, p.runId)).length) {
      await collab.transitionRun(p.runId, ["queued"], "superseded", { finished_at: iso() });
      return;
    }
    const task = (await collab.getTask(p.taskId)) as CollabTaskRow;
    if (p.epoch < task.epoch) {
      await collab.transitionRun(p.runId, ["queued"], "cancelled", { finished_at: iso(), note: "stale epoch" });
      return;
    }
    if (Date.parse(p.deadlineAt) < Date.now()) {
      await collab.transitionRun(p.runId, ["queued"], "failed", { finished_at: iso(), note: "deadline passed in queue" });
      await systemReply(p, "I couldn't get to this in time. Please send it again.");
      return;
    }
    const agent = await d.repo.getAgent(p.workspaceId, p.agentId);
    if (!agent || !runnable(agent)) {
      await collab.transitionRun(p.runId, ["queued"], "failed", { finished_at: iso(), note: "collaborator not runnable" });
      await systemReply(p, "This collaborator isn't set up to run (it needs a runner and a directory).");
      return;
    }
    if (!(await collab.transitionRun(p.runId, ["queued"], "running", { started_at: iso() }))) return; // cancelled while we looked
    await postStatus(p);

    const state: RunState = {
      payload: p,
      sessionId: "",
      replied: false,
      replyMessageId: null,
      isCompleted: false,
      workNote: null,
      answeredTriggers: [],
      edits: 0,
    };
    let sessionId: string | null = task.session_id;
    let timer: NodeJS.Timeout | undefined;
    let progressTimer: NodeJS.Timeout | undefined;
    try {
      const folded = await collab.supersededSince(p.taskId, p.runId);
      state.answeredTriggers = [...folded.map((r) => r.trigger_message_id ?? ""), p.trigger.messageId].filter(Boolean);
      const deps = d.depsFor(p.workspaceId, agent.space_id);

      // Session: resume the task's own, or start a new one.
      let session = sessionId ? await d.repo.getSession(p.workspaceId, sessionId) : undefined;
      if (session?.archived_at) session = undefined;
      const resumed = Boolean(session);
      if (!session) {
        const dir = await d.repo.getDirectoryByPath(p.workspaceId, agent.runner!, agent.directory!);
        const model = agent.model ?? dir?.default_model ?? null;
        if (!model) throw new Error("the collaborator has no model (set one on the agent, or a default model on its directory)");
        session = await d.repo.createSession({
          workspaceId: p.workspaceId,
          spaceId: agent.space_id,
          type: "collab",
          title: `chat · ${
            p.participants
              .filter((x) => x.type === "user")
              .map((x) => x.name)
              .join(", ") || p.channelId
          }`,
          runner: agent.runner!,
          directory: agent.directory!,
          model,
          interactive: false,
          agentId: agent.id,
          directoryId: dir?.id ?? null,
        });
        sessionId = session.id;
        await collab.patchTask(p.taskId, { session_id: session.id });
      }
      state.sessionId = session.id;
      active.set(p.runId, { sessionId: session.id });

      // Where this run starts in the session, and a file checkpoint — what rollback rewinds to.
      const thread = await d.repo.currentThread(session.id);
      if (!thread) throw new Error("session has no open thread");
      const startIdx = await collab.nextMessageIdx(thread.id);
      const snap = await snapshotDirectory(deps.dispatch, session.runner, session.directory).catch(() => ({ error: "failed" as const }));
      await collab.patchRun(p.runId, {
        session_id: session.id,
        thread_id: thread.id,
        start_idx: startIdx,
        checkpoint_ref: "ref" in snap ? snap.ref : null,
        checkpoint_sha: "sha" in snap ? snap.sha : null,
      });

      const toodle = d.toodleFor(p.workspaceId);
      const remaining = Date.parse(p.deadlineAt) - Date.now();
      if (remaining > 0)
        timer = setTimeout(() => {
          timedOut.add(p.runId);
          abortSession(session!.id);
        }, remaining);

      // Progress: the status line shows the tool being run (throttled; best-effort).
      let lastTool: string | null = null;
      let editedTool: string | null = null;
      const every = d.progressEveryMs ?? 8_000;
      const flush = () => {
        progressTimer = undefined;
        if (!lastTool || lastTool === editedTool || state.replied) return;
        editedTool = lastTool;
        void setStatus(p, "working", `running ${lastTool}`);
      };

      if (cancelRequested.has(p.runId)) throw new Error("cancelled before start");
      await runLoop({
        deps,
        session,
        agent,
        model: session.model,
        apiKey: "",
        userMessage: buildFrame(p, { resumed, supersededTriggers: state.answeredTriggers }),
        // Frames still reach the decode UI room (someone may watch the collaborator work) and feed the status line.
        emitOverride: (frame) => {
          deps.hub.broadcast(session!.workspace_id, session!.id, frame);
          if (frame.type === "tool_start" && !["send_reply", "edit_reply", "describe_message_format"].includes(frame.name)) {
            lastTool = frame.name;
            progressTimer ??= setTimeout(flush, every);
          }
        },
        hooks: {
          extraTools: collabTools(state, { repo: collab, toodle }, () => isStale(p)),
          systemExtra: collabSystemPrompt(p),
          shouldStop: () => state.replied,
          onIdle: (() => {
            let nudged = 0;
            return () =>
              nudged++ < 2
                ? "You finished without sending a reply. Nothing you wrote is visible to the user. Call send_reply now (is_completed=false if you are still waiting for something)."
                : null;
          })(),
        },
      });
    } catch (err) {
      d.log.error({ err, runId: p.runId }, "collab run failed");
      await collab.patchRun(p.runId, { note: String((err as Error).message ?? err).slice(0, 500) });
    } finally {
      if (timer) clearTimeout(timer);
      if (progressTimer) clearTimeout(progressTimer);
      active.delete(p.runId);
    }

    // Outcome. A rollback may have raced us: transitions only apply from `running`.
    const finished = iso();
    if (state.replied) {
      if (await collab.transitionRun(p.runId, ["running"], "done", { finished_at: finished })) {
        await collab.patchTask(p.taskId, { work_note: state.workNote, status: state.isCompleted ? "completed" : "open" });
        await setStatus(p, "done");
      }
      cancelRequested.delete(p.runId);
    } else if (cancelRequested.delete(p.runId)) {
      if (await collab.transitionRun(p.runId, ["running"], "cancelled", { finished_at: finished }))
        await setStatus(p, "stopped", "Stopped. Anything I'd already changed on disk is still there.");
    } else {
      const was = timedOut.delete(p.runId);
      const latest = await collab.getRun(p.runId);
      if (await collab.transitionRun(p.runId, ["running"], "failed", { finished_at: finished })) {
        await setStatus(p, "failed", was ? "Ran out of time" : "Couldn't finish");
        await systemReply(
          p,
          was
            ? "I ran out of time on this. The task is still open — tell me to continue and I'll pick it up."
            : `I couldn't finish this${latest?.note ? `: ${latest.note}` : "."} The task is still open; you can try again.`,
        );
      }
    }
  }

  // -- cancel / rollback -----------------------------------------------------------------------------------
  async function cancelRun(workspaceId: string, runId: string): Promise<boolean> {
    const run = await collab.getRun(runId);
    if (!run || run.workspace_id !== workspaceId) return false;
    if (await collab.transitionRun(runId, ["queued"], "cancelled", { finished_at: iso(), note: "cancelled before start" })) return true;
    if (run.state === "running") {
      cancelRequested.add(runId);
      const a = active.get(runId);
      if (a) abortSession(a.sessionId);
      return true;
    }
    return false;
  }

  /**
   * Roll the conversation back to just before `runId`'s trigger: runs from there on are undone (in-flight ones stopped),
   * each affected task's session is rewound (and optionally the files restored), the chat hides those messages.
   */
  async function rollbackFromRun(workspaceId: string, runId: string, restoreFiles: boolean): Promise<{ runs: number }> {
    const run = await collab.getRun(runId);
    if (!run || run.workspace_id !== workspaceId || !run.trigger_message_id) return { runs: 0 };
    const undone = await collab.runsFrom(workspaceId, run.channel_id, run.agent_id, run.run_id);
    const byTask = new Map<string, typeof undone>();
    for (const r of undone) byTask.set(r.task_id, [...(byTask.get(r.task_id) ?? []), r]);

    // 1. Bump epochs + stop anything in flight BEFORE taking the task lock (a running run holds it).
    for (const [taskId, runs] of byTask) {
      const task = await collab.getTask(taskId);
      if (!task) continue;
      await collab.patchTask(taskId, { epoch: task.epoch + 1, status: "open" });
      for (const r of await collab.activeRunsForTask(taskId)) {
        if (!runs.some((u) => u.run_id === r.run_id)) continue;
        if (r.state === "queued") await collab.transitionRun(r.run_id, ["queued"], "cancelled", { finished_at: iso(), note: "rolled back" });
        else {
          cancelRequested.add(r.run_id);
          const a = active.get(r.run_id);
          if (a) abortSession(a.sessionId);
        }
      }
    }
    // The chat forgets those messages right away.
    await d.toodleFor(workspaceId).hide({ botId: run.bot_id, channelId: run.channel_id, fromMessageId: run.trigger_message_id });

    // 2. Rewind sessions (and files) once each task's current run has let go of the lock.
    for (const [taskId, runs] of byTask) {
      await withTaskLock(taskId, async () => {
        const first = runs[0]!;
        const task = await collab.getTask(taskId);
        const session = task?.session_id ? await d.repo.getSession(workspaceId, task.session_id) : undefined;
        if (session) {
          const current = await d.repo.currentThread(session.id);
          if (current && first.thread_id === current.id && first.start_idx !== null) await collab.deleteMessagesFrom(current.id, first.start_idx);
          else await collab.patchTask(taskId, { session_id: null }); // compacted / reset since: the next run starts fresh from the snapshot
          if (restoreFiles && first.checkpoint_ref) {
            const res = await restoreSnapshot(d.depsFor(workspaceId, session.space_id).dispatch, session.runner, session.directory, first.checkpoint_ref, {
              removeNew: true,
            });
            if (!res.ok) d.log.warn({ taskId, error: res.error }, "collab rollback: file restore failed");
          }
        }
        for (const r of runs)
          await collab.transitionRun(r.run_id, ["queued", "running", "done", "failed", "cancelled", "superseded"], "rolled_back", {
            finished_at: r.finished_at ?? iso(),
          });
      });
    }
    return { runs: undone.length };
  }

  // -- inbound from Toodle (collab.receive) --------------------------------------------------------------------
  async function receive(workspaceId: string, ev: CollabEvent): Promise<ReceiveResult> {
    if (!ev?.eventId || !ev.agentId || !ev.botId || !ev.channelId || !ev.trigger?.messageId) throw new Error("invalid collaborator event");

    // Controls on status messages (decode's own buttons) — idempotent, no run of their own.
    const actionId = ev.trigger.type === "action" ? (ev.trigger.actionId ?? "") : "";
    if (actionId.startsWith(BUTTON_CANCEL)) {
      const run = await collab.getRun(actionId.slice(BUTTON_CANCEL.length));
      if (run && run.channel_id === ev.channelId && run.agent_id === ev.agentId) await cancelRun(workspaceId, run.run_id);
      return { ok: true, ignored: "cancel" };
    }
    if (actionId.startsWith(BUTTON_ROLLBACK)) {
      const [rid, withFiles] = actionId.slice(BUTTON_ROLLBACK.length).split(":");
      const run = rid ? await collab.getRun(rid) : undefined;
      if (run && run.channel_id === ev.channelId && run.agent_id === ev.agentId) await rollbackFromRun(workspaceId, run.run_id, withFiles === "files");
      return { ok: true, ignored: "rollback" };
    }

    // At-most-once: the Toodle event id is the idempotency key (a redelivery never starts a second run).
    if (await collab.getRunByEvent(ev.eventId)) return { ok: true, duplicate: true };
    const agent = await d.repo.getAgent(workspaceId, ev.agentId);
    if (!agent || agent.type !== "collaborator") return { ok: true, ignored: "unknown collaborator" };

    let task = await collab.openTask(workspaceId, ev.channelId, ev.agentId);
    const priorWorkNote = task ? null : await collab.lastWorkNote(workspaceId, ev.channelId, ev.agentId);
    task ??= await collab.createTask({ workspaceId, channelId: ev.channelId, agentId: ev.agentId, botId: ev.botId });
    const previous = await collab.previousSeenRun(task.id);

    const p: RunPayload = {
      workspaceId,
      eventId: ev.eventId,
      runId: ulid(),
      taskId: task.id,
      epoch: task.epoch,
      statusMessageId: ulid(),
      botId: ev.botId,
      agentId: ev.agentId,
      channelId: ev.channelId,
      mode: ev.mode,
      trigger: ev.trigger,
      snapshot: ev.snapshot ?? [],
      participants: ev.participants ?? [],
      sinceMessageId: previous?.trigger_message_id ?? null,
      priorWorkNote,
      deadlineAt: new Date(Date.now() + RUN_DEADLINE_MS).toISOString(),
    };
    if (!(await collab.insertRun(p))) return { ok: true, duplicate: true };
    await collab.patchTask(task.id, {}); // touch: keeps the task open
    void withTaskLock(task.id, () => executeRun(p)).catch((err) => d.log.error({ err, runId: p.runId }, "collab: run crashed"));
    return { ok: true, runId: p.runId };
  }

  // -- bots ----------------------------------------------------------------------------------------------------
  /** Tell Toodle this collaborator exists (or changed). Idempotent. Failures are non-fatal (re-synced periodically). */
  async function syncAgent(
    a: Pick<AgentRow, "id" | "workspace_id" | "type" | "name" | "description" | "runner" | "directory">,
    deleted = false,
  ): Promise<void> {
    if (a.type !== "collaborator") return;
    await d.toodleFor(a.workspace_id).syncBot({ agentId: a.id, name: a.name, description: a.description, enabled: runnable(a), deleted });
  }

  async function syncAll(workspaceId?: string): Promise<number> {
    const agents = (await collab.listCollaboratorAgents()).filter((a) => !workspaceId || a.workspace_id === workspaceId);
    let ok = 0;
    for (const a of agents)
      try {
        await syncAgent(a);
        ok++;
      } catch (err) {
        d.log.warn({ err, agentId: a.id }, "collab: bot sync failed");
      }
    return ok;
  }

  /** Runs executing when the process died never resume (a RUN is never blindly retried): fail them visibly. */
  async function recover(): Promise<number> {
    const orphans = (await collab.orphanedRuns()).filter((r) => !active.has(r.run_id));
    for (const run of orphans) {
      const p = JSON.parse(run.payload_json) as RunPayload;
      if (await collab.transitionRun(run.run_id, ["queued", "running"], "failed", { finished_at: iso(), note: "worker restarted" })) {
        if (run.state === "running") await setStatus(p, "failed", "Interrupted");
        await systemReply(p, "I was interrupted (the service restarted). The task is still open; you can try again.");
      }
    }
    return orphans.length;
  }

  const listRuns = (workspaceId: string, channelId?: string) => collab.listRuns(workspaceId, channelId);

  return { receive, listRuns, cancelRun, rollbackFromRun, syncAgent, syncAll, recover, executeRun, isRunning: (runId: string) => active.has(runId) };
}

export type CollabService = ReturnType<typeof createCollabService>;
