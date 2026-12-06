import { Effect } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { HostError } from "@twodb/plugin-protocol";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Every query is scoped to one workspace + the Spaces the actor may act in, derived from the verified
 * invocation the console attached to this call.
 *
 * Inkeep's boards/pins are workspace-scoped like the legacy TwoPin app (an optional `space_id` column is
 * kept so a board can be pinned to a Space, but reads stay workspace-wide); bookmark folders/bookmarks are
 * workspace-scoped and synced to browsers.
 */
export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (API keys / console scope "all Spaces"). */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in. Ignored otherwise. */
  spaceIds: string[];
  /** Stable actor id recorded on writes: `user:<id>` or `agent:<id>`. */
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

/** Whether `spaceId` is a real Space of this workspace (host `spaces.validate`). */
export const validSpace = (spaceId: string): Effect.Effect<boolean, HostError, CurrentInvocation | PluginClient> =>
  Effect.map(Effect.flatMap(PluginClient, (client) => client.spaces.validate(spaceId)), (valid) => valid);

export const scope = Effect.map(CurrentInvocation, scopeOf);

