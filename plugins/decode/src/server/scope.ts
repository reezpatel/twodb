import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Everything is scoped to one workspace (all decode data is workspace-wide, like legacy artisan; Spaces only
 * filter/label sessions, agents, directories). Derived from the verified invocation — never from the payload.
 */
export interface Scope {
  workspaceId: string;
  /** Actor may act in every Space (the console cannot enumerate them → `spaceIds` is empty). */
  allSpaces: boolean;
  /** Spaces the actor may use when `allSpaces` is false. */
  spaceIds: string[];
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

/**
 * Explicit record assignment wins over the console's current Space view filter.
 * The filter is not a permission boundary in Decode: its records are workspace-wide
 * and the console lists every Space for directory assignment. Omitted assignments
 * keep the old fallback to the first selected Space.
 */
export const resolveSpace = (scope: Scope, requested?: unknown): string => {
  const want = typeof requested === "string" && requested ? requested : undefined;
  return want ?? scope.spaceIds[0] ?? DEFAULT_SPACE;
};

export const allowsSpace = (scope: Scope, spaceId: string): boolean => scope.allSpaces || scope.spaceIds.includes(spaceId);

export const scope = Effect.map(CurrentInvocation, scopeOf);
