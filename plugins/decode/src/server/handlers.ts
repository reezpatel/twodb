import { makeCrudHandlers, type Handler } from "./handlers/index.js";
import { Effect } from "effect";
import { conflict } from "./errors.js";
import { runtimeRef } from "./runtime/services.js";
import { runtimeSessionHandlers } from "./handlers/runtime-sessions.js";
import { runtimeWorkspaceHandlers } from "./handlers/runtime-workspace.js";
import { runtimeInfraHandlers } from "./handlers/runtime-infra.js";
import { ziaHandlers } from "./handlers/zia.js";
import { collabHandlers, withBotSync } from "./handlers/collab.js";

/**
 * Final RPC surface: A's CRUD handlers (with live-state hooks wired to the runtime) merged with the runtime handlers
 * (sessions.create/messages/attachments/queue/compact, git/files/console/editor, models/runners, checkpoints, headless runs).
 */
const crud = makeCrudHandlers({
  live: (sessionId) => {
    const snap = runtimeRef.current?.runner.snapshot(sessionId);
    return snap ? { running: snap.running, queue: snap.queue, ask: snap.ask, compacting: snap.compacting } : { running: false, queue: [], ask: null, compacting: false };
  },
  beforeDeleteSession: (session) => {
    const rt = runtimeRef.current;
    if (!rt) return Effect.void;
    if (!rt.runner.isIdle(session.id)) return Effect.fail(conflict("session running"));
    rt.runner.clearQueue(session.id);
    return Effect.void;
  },
  onPrsChanged: (workspaceId, sessionId, prs) => Effect.sync(() => runtimeRef.current?.hub.broadcast(workspaceId, sessionId, { type: "pr", prs })),
});

export const handlers: Record<string, Handler> = {
  ...withBotSync(crud),
  ...collabHandlers,
  ...ziaHandlers,
  ...runtimeSessionHandlers,
  ...runtimeWorkspaceHandlers,
  ...runtimeInfraHandlers,
};
export type DecodeHandlers = typeof handlers;
