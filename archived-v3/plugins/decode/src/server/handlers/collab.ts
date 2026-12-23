import { Effect } from "effect";
import { fail, invalid } from "../errors.js";
import { rh, tp } from "./runtime-util.js";
import type { Handler } from "./util.js";
import type { CollabEvent } from "../collab/types.js";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import { runtimeRef } from "../runtime/services.js";

/** The only plugin allowed to push collaborator events: Toodle (bridge caller, authenticated by the console). */
const TOODLE = "toodle";

export const collabHandlers: Record<string, Handler> = {
  /** Toodle → decode: one durable event per person message/mention/button click aimed at a collaborator bot. */
  "collab.receive": rh((ctx) =>
    Effect.gen(function* () {
      if (ctx.invocation.caller.kind !== "plugin" || ctx.invocation.caller.pluginId !== TOODLE)
        return yield* Effect.fail(fail("forbidden", "collab.receive may only be called by toodle"));
      return yield* tp(() => ctx.rt.collab.receive(ctx.workspaceId, ctx.body as unknown as CollabEvent));
    }),
  ),
  "collab.cancel": rh((ctx) =>
    Effect.gen(function* () {
      const runId = String(ctx.body.runId ?? "");
      if (!runId) return yield* Effect.fail(invalid("runId required"));
      const ok = yield* tp(() => ctx.rt.collab.cancelRun(ctx.workspaceId, runId));
      if (!ok) return yield* Effect.fail(fail("not_found", "run not found or already finished"));
      return { ok: true };
    }),
  ),
  "collab.rollback": rh((ctx) =>
    Effect.gen(function* () {
      const runId = String(ctx.body.runId ?? "");
      if (!runId) return yield* Effect.fail(invalid("runId required"));
      const res = yield* tp(() => ctx.rt.collab.rollbackFromRun(ctx.workspaceId, runId, ctx.body.restoreFiles === true));
      if (!res.runs) return yield* Effect.fail(fail("not_found", "run not found"));
      return { ok: true, ...res };
    }),
  ),
  "collab.runs.list": rh((ctx) =>
    Effect.gen(function* () {
      const channelId = typeof ctx.body.channelId === "string" ? ctx.body.channelId : undefined;
      const rows = yield* tp(() => ctx.rt.collab.listRuns(ctx.workspaceId, channelId));
      return rows.map((r) => ({
        runId: r.run_id,
        taskId: r.task_id,
        agentId: r.agent_id,
        channelId: r.channel_id,
        state: r.state,
        sessionId: r.session_id,
        note: r.note,
        createdAt: r.created_at,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
      }));
    }),
  ),
  /** Re-register every collaborator agent of the workspace as a Toodle bot (e.g. after installing Toodle later). */
  "collab.bots.sync": rh((ctx) =>
    Effect.gen(function* () {
      const synced = yield* tp(() => ctx.rt.collab.syncAll(ctx.workspaceId));
      return { ok: true, synced };
    }),
  ),
};

/**
 * Keep Toodle's bots in step with collaborator agents: after agents.create/update/delete succeed, (best-effort, never failing
 * the RPC) register / update / disable the agent's bot. A periodic `syncAll` in main.ts heals missed syncs (Toodle not installed yet…).
 */
export const withBotSync = (crud: Record<string, Handler>): Record<string, Handler> => {
  const wrap = (name: string, after: (result: any, input: any, workspaceId: string) => Promise<void>): Handler => {
    const inner = crud[name]!;
    return (input) =>
      Effect.flatMap(inner(input), (result) =>
        Effect.flatMap(CurrentInvocation, (invocation) =>
          Effect.sync(() => {
            const rt = runtimeRef.current;
            if (rt) void after(result, input, invocation.actor.workspaceId).catch(() => undefined);
            return result;
          }),
        ),
      );
  };
  const sync = (a: any, workspaceId: string, deleted = false) =>
    runtimeRef.current?.collab.syncAgent(
      {
        id: a.id,
        workspace_id: workspaceId,
        type: a.type,
        name: a.name ?? "",
        description: a.description ?? "",
        runner: a.runner ?? null,
        directory: a.directory ?? null,
      },
      deleted,
    ) ?? Promise.resolve();
  return {
    ...crud,
    "agents.create": wrap("agents.create", (r, _i, w) => sync(r, w)),
    "agents.update": wrap("agents.update", (r, _i, w) => sync(r, w)),
    // Delete: the row is gone — disable the bot by id (Toodle keeps its history).
    "agents.delete": wrap("agents.delete", (_r, i, w) => sync({ id: String(i?.id ?? ""), type: "collaborator" }, w, true)),
  };
};
