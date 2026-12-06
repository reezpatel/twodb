import { Effect } from "effect";
import { CurrentInvocation, type HostError } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { fail } from "./errors.js";

/**
 * Workspace + Space scoping derived from the verified invocation the console signed — never from the payload.
 *
 * Fincal access is workspace-level: every member sees every Space (there are no per-Space roles). A Space is a fully
 * isolated "book"; every table carries `workspace_id` + `space_id` and every query filters by both.
 */
export interface Scope {
  workspaceId: string;
  /** The actor may act in every Space of the workspace (`all` filter: console scope "all spaces", API keys without a selection). */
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

/** Narrows a request to one Space: it must be given and allowed, else `space_forbidden` (403) / `invalid_input` (400). */
export const requireSpace = (scope: Scope, spaceId: string | undefined): Effect.Effect<string, HostError> =>
  !spaceId ? fail("invalid_input", "spaceId is required") : allowsSpace(scope, spaceId) ? Effect.succeed(spaceId) : fail("space_forbidden", "space_forbidden");

/** The actor's invocation scope, as an Effect. */
export const scope = Effect.map(CurrentInvocation, scopeOf);
