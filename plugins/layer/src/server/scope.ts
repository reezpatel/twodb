import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Layer is workspace-scoped (all members read-write); the Space is only a label on board
 * groups. Derived from the verified invocation the console attached to this call — never input.
 */
export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (console scope "all Spaces"). */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in (possibly empty). */
  spaceIds: string[];
  /** Stable actor id recorded on every change: `user:<id>` or `agent:<id>`. */
  actor: string;
  userId: string | null;
}

export const actorOf = (invocation: PluginInvocation): string =>
  invocation.actor.kind === "automation" ? `agent:${invocation.actor.userId ?? "unknown"}` : `user:${invocation.actor.userId ?? "unknown"}`;

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
  actor: actorOf(invocation),
  userId: invocation.actor.userId,
});

/** Whether the actor may act in `spaceId`. */
export const allowsSpace = (scope: Scope, spaceId: string): boolean => scope.allSpaces || scope.spaceIds.includes(spaceId);

export const scope = Effect.map(CurrentInvocation, scopeOf);

