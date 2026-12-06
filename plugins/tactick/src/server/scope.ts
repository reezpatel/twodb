import { Effect } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Workspace + Space scoping derived from the verified invocation the console signed — never from the payload.
 *
 * Tactick access is workspace-level: every member sees every Space and project (there are no per-project roles).
 * A project carries its `space_id`; every query filters by `workspace_id` (and, where the caller narrowed, the
 * allowed Spaces).
 */
export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (`all` filter). */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in. */
  spaceIds: string[];
  /** Stable actor id recorded on writes (the user id, or null for automation). */
  userId: string | null;
}

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
  userId: invocation.actor.userId,
});

/** Whether the actor may act in `spaceId`. */
export const allowsSpace = (scope: Scope, spaceId: string): boolean => scope.allSpaces || scope.spaceIds.includes(spaceId);

/** The actor's invocation scope, as an Effect. */
export const scope = Effect.map(CurrentInvocation, scopeOf);

/**
 * Validates client-chosen Space ids against the host (`spaces.validate`): drops ids that are not Spaces of this
 * workspace. With all-Space access the actor's filter can't distinguish a bogus id from a real one, so anything the
 * UI hands over goes through this.
 */
export const validateSpaces = (
  spaceIds: readonly string[],
): Effect.Effect<string[], import("@twodb/plugin-protocol").HostError, CurrentInvocation | PluginClient> =>
  Effect.map(
    Effect.forEach(spaceIds, (id) => Effect.map(PluginClient.pipe(Effect.flatMap((client) => client.spaces.validate(id))), (valid) => (valid ? id : null)), {
      concurrency: 8,
    }),
    (kept) => kept.filter((id) => id !== null),
  );
