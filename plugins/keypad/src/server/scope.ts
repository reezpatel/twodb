import { Effect } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Every query is scoped to one workspace + the Spaces the actor may act in. Derived from the verified
 * invocation the console attached to this call.
 *
 * A record's Space is intrinsic (`database_record.space_id`): records are looked up by id inside the
 * allowed set, writes take the Space of the record (or of the parent for creates at the root), and
 * nothing ever moves across Spaces.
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

/** Legacy sentinel: the id Garden used before Spaces existed. Only kept for old rows, never chosen for new records. */
export const DEFAULT_SPACE = "default";

/**
 * Spaces the actor may read. `all` → every Space of the workspace; the plugin cannot enumerate the
 * console's Spaces, so callers narrow it explicitly (`tree.get { spaceIds }`) or the data decides
 * (`distinct space_id`) — an all-Space actor with neither gets an empty list. `selected` is honoured as given.
 */
export const spacesOf = (invocation: PluginInvocation, candidates?: readonly string[]): string[] =>
  invocation.actor.spaceFilter.kind === "all"
    ? [...new Set(candidates ?? [])]
    : invocation.actor.spaceFilter.ids.filter((id) => !candidates || candidates.includes(id));

/** The Space a root-level create lands in when the caller didn't choose one: the first selected one (none with all-Space access). */
export const spaceOf = (invocation: PluginInvocation): string | undefined =>
  invocation.actor.spaceFilter.kind === "all" || invocation.actor.spaceFilter.ids.length === 0 ? undefined : invocation.actor.spaceFilter.ids[0];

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

/**
 * Drops ids that are not Spaces of this workspace (host `spaces.validate`). With all-Space access the actor's
 * filter cannot tell a bogus id from a real one, so client-chosen Space lists go through this.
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

/** Narrows a scope to exactly one Space (must be allowed, else `space_forbidden`). */
export const inSpace = (scope: Scope, spaceId: string): Scope =>
  scope.allSpaces || scope.spaceIds.includes(spaceId) ? { ...scope, allSpaces: false, spaceIds: [spaceId] } : scope;

export const scope = Effect.map(CurrentInvocation, scopeOf);
