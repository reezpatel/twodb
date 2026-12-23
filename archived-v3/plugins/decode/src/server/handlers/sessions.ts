import { Effect } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";
import { invalid, notFound } from "../errors.js";
import { messageOut, prsOut, sessionOut } from "../domain/serializers.js";
import type { SessionRow } from "../domain/rows.js";
import { parseJson, type SessionFilter } from "../repository.js";
import { handler, idOf, optString, type Handler } from "./util.js";

export const INSPECT_RETENTION_DAYS = 3;
export const MESSAGE_PAGE_ROUNDS = 2;

/** Live (in-memory) state of a session, owned by the session runner (backend B). */
export interface LiveState {
  running: boolean;
  queue: unknown[];
  ask: unknown;
  /** A compaction is in flight (no run, but the session is busy). */
  compacting?: boolean;
}

/** Hooks the runtime (B) supplies to complete handlers that touch live state. All optional. */
export interface CrudHooks {
  /** Snapshot of run/queue/ask/compaction for `sessions.get` (default: idle). */
  live?: (sessionId: string) => LiveState;
  /** Called before `sessions.delete`; fail (e.g. `conflict("session running")`) to refuse; may clear the queue. */
  beforeDeleteSession?: (session: SessionRow) => Effect.Effect<void, HostError>;
  /** Called after a session was deleted (best effort). */
  afterDeleteSession?: (session: SessionRow) => Effect.Effect<void, never>;
  /** Called when the linked PR list of a session changed (broadcast `{type:"pr", prs}` to viewers). */
  onPrsChanged?: (workspaceId: string, sessionId: string, prs: Array<{ id: string; url: string }>) => Effect.Effect<void, never>;
}

const IDLE: LiveState = { running: false, queue: [], ask: null, compacting: false };
const PR_URL = /^https?:\/\/[\w.-]+\/[^/]+\/[^/]+\/pull\/\d+/;

export const sessionHandlers = (hooks: CrudHooks = {}): Record<string, Handler> => ({
  "sessions.list": handler(({ repo, workspaceId, body }) => {
    const filter: SessionFilter = {};
    const all = body.all === "1" || body.all === 1 || body.all === true;
    const type = optString(body.type);
    const agentId = optString(body.agentId);
    if (agentId) filter.agentId = agentId;
    if (body.archived === "include") filter.archived = "include";
    if (!all && !agentId) filter.type = type ?? "directory";
    else if (type) filter.type = type;
    for (const k of ["runner", "directory", "spaceId"] as const) {
      const v = optString(body[k]);
      if (v) filter[k] = v;
    }
    return Effect.map(repo.listSessions(workspaceId, filter), (rows) => rows.map((r) => sessionOut(r, hooks.live?.(r.id))));
  }),

  "sessions.get": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const session = yield* repo.getSession(workspaceId, id);
      if (!session) return yield* Effect.fail(notFound());
      // Windowed transcript (last MESSAGE_PAGE_ROUNDS rounds); older rounds come via sessions.messages.list.
      const tail = yield* repo.listSessionMessagesTail(id, MESSAGE_PAGE_ROUNDS);
      const usageRow = yield* repo.getUsage(id);
      // Context fill = prompt size of the most recent request, not the lifetime sum.
      let contextTokens = 0;
      for (let i = tail.messages.length - 1; i >= 0; i--) {
        if (tail.messages[i]!.role !== "assistant") continue;
        const u = parseJson<{ usage?: { prompt_tokens?: number } | null }>(tail.messages[i]!.meta_json, {}).usage;
        if (u?.prompt_tokens) {
          contextTokens = u.prompt_tokens;
          break;
        }
      }
      if (!contextTokens) contextTokens = yield* repo.lastPromptTokens(id);
      const usage = usageRow
        ? {
            inputTokens: usageRow.input_tokens,
            outputTokens: usageRow.output_tokens,
            cachedTokens: usageRow.cached_tokens,
            contextTokens,
            calls: usageRow.calls,
            costUsd: usageRow.cost_usd,
          }
        : null;
      const live = hooks.live?.(id) ?? IDLE;
      const prs = yield* repo.listSessionPrs(workspaceId, id);
      return {
        ...sessionOut(session, live),
        plan: parseJson<unknown>(session.plan_json, null),
        running: live.running,
        queue: live.queue,
        ask: live.ask,
        compacting: live.compacting ?? false,
        prs: prsOut(prs),
        usage,
        messages: tail.messages.map(messageOut),
        hasMoreMessages: tail.hasMore,
      };
    }),
  ),

  /** Older transcript rounds (chat scroll-up pagination). */
  "sessions.messages.list": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const before = optString(body.before);
      if (!before) return yield* Effect.fail(invalid("before is required"));
      if (!(yield* repo.getSession(workspaceId, id))) return yield* Effect.fail(notFound());
      const rounds = Math.max(1, Math.min(50, Number(body.rounds) || MESSAGE_PAGE_ROUNDS));
      const tail = yield* repo.listSessionMessagesTail(id, rounds, before);
      return { messages: tail.messages.map(messageOut), hasMore: tail.hasMore };
    }),
  ),

  "sessions.inspect.get": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const inspectId = yield* idOf(body, "inspectId");
      if (!(yield* repo.getSession(workspaceId, id))) return yield* Effect.fail(notFound());
      const snap = yield* repo.getInspectRound(id, inspectId);
      if (!snap) return yield* Effect.fail(notFound(`expired (retention ${INSPECT_RETENTION_DAYS} days)`));
      return snap;
    }),
  ),

  "sessions.update": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      if (!(yield* repo.getSession(workspaceId, id))) return yield* Effect.fail(notFound());
      if (typeof body.title === "string" && body.title) yield* repo.renameSession(workspaceId, id, body.title);
      if (body.archived !== undefined) yield* repo.setSessionArchived(workspaceId, id, Boolean(body.archived));
      if (body.marker !== undefined) {
        const m = body.marker;
        if (m !== null && m !== "ip" && m !== "do" && m !== "at" && m !== "re" && m !== "ho")
          return yield* Effect.fail(invalid("marker must be ip|re|do|at|ho|null"));
        yield* repo.setSessionMarker(workspaceId, id, m);
      }
      if (body.viewed === true) yield* repo.markSessionViewed(workspaceId, id);
      if (body.prUrl !== undefined) {
        const url = (typeof body.prUrl === "string" ? body.prUrl : "").trim();
        if (url && !PR_URL.test(url)) return yield* Effect.fail(invalid("not a pull request URL"));
        if (url) yield* repo.addSessionPr(workspaceId, id, url);
        const rows = yield* repo.listSessionPrs(workspaceId, id);
        if (hooks.onPrsChanged) yield* hooks.onPrsChanged(workspaceId, id, prsOut(rows));
      }
      if (body.notes !== undefined) {
        const notes = typeof body.notes === "string" && body.notes ? body.notes.slice(0, 100_000) : null;
        yield* repo.setSessionNotes(workspaceId, id, notes);
      }
      if (typeof body.model === "string" && body.model) yield* repo.setSessionModel(workspaceId, id, body.model);
      if (body.thinkingLevel !== undefined) yield* repo.setSessionThinkingLevel(workspaceId, id, (body.thinkingLevel as string | null) ?? null);
      if (body.plan !== undefined) yield* repo.setSessionPlan(id, (body.plan as Array<{ description: string; status: string }> | null) ?? null);
      const session = yield* repo.getSession(workspaceId, id);
      if (!session) return yield* Effect.fail(notFound());
      return { ...sessionOut(session, hooks.live?.(id)), plan: parseJson<unknown>(session.plan_json, null) };
    }),
  ),

  "sessions.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const doomed = yield* repo.getSession(workspaceId, id);
      if (doomed && hooks.beforeDeleteSession) yield* hooks.beforeDeleteSession(doomed);
      const ok = yield* repo.deleteSession(workspaceId, id);
      if (ok && doomed && hooks.afterDeleteSession) yield* hooks.afterDeleteSession(doomed);
      return { ok };
    }),
  ),

  "sessions.prs.list": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      return { prs: prsOut(yield* repo.listSessionPrs(workspaceId, id)) };
    }),
  ),

  "sessions.prs.delete": handler(({ repo, workspaceId, body }) =>
    Effect.gen(function* () {
      const id = yield* idOf(body);
      const prId = yield* idOf(body, "prId");
      const ok = yield* repo.removeSessionPr(workspaceId, id, prId);
      const prs = prsOut(yield* repo.listSessionPrs(workspaceId, id));
      if (hooks.onPrsChanged) yield* hooks.onPrsChanged(workspaceId, id, prs);
      return { ok };
    }),
  ),
});
