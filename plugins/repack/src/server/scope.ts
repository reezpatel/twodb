import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";

/**
 * Repack is a workspace-wide inventory: every query filters by the invocation's workspace id (never a payload
 * field). `actor` is recorded on the activity log: `user:<id>` or `agent:<id>`.
 */
export interface Scope {
  workspaceId: string;
  actor: string;
}

export const scope: Effect.Effect<Scope, never, CurrentInvocation> = Effect.map(CurrentInvocation, (invocation) => ({
  workspaceId: invocation.actor.workspaceId,
  actor: `${invocation.actor.kind === "automation" ? "agent" : "user"}:${invocation.actor.userId ?? "unknown"}`,
}));
