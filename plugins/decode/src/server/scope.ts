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

/** Space a new record lands in: the payload's `spaceId` when the invocation allows it, else the first allowed (or "default" for all-Space actors). */
export const resolveSpace = (scope: Scope, requested?: unknown): string => {
  const want = typeof requested === "string" && requested ? requested : undefined;
  if (want && (scope.allSpaces || scope.spaceIds.includes(want))) return want;
  return scope.spaceIds[0] ?? want ?? DEFAULT_SPACE;
};

export const allowsSpace = (scope: Scope, spaceId: string): boolean => scope.allSpaces || scope.spaceIds.includes(spaceId);

export const scope = Effect.map(CurrentInvocation, scopeOf);
