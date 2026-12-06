import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Every query is scoped to one workspace + the Spaces the actor may act in, derived from the verified
 * invocation the console attached to this call.
 *
 * TwoDoo tasks/lists/boards/habits carry an intrinsic `space_id`: reads filter by the allowed set (empty =
 * every Space of the workspace, which is what `spaceFilter.kind === "all"` means), writes take the Space the
 * caller supplies (validated against the allowed set) or the Space of the parent record.
 */
export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (API keys / console scope "all Spaces"). */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in (non-empty). Ignored otherwise. */
  spaceIds: string[];
  /** Stable actor id recorded on writes: `user:<id>` or `agent:<id>`. */
  actor: string;
  userId: string | null;
}

export const DEFAULT_SPACE = "default";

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
