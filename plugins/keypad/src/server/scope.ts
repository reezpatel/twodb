import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * Every query is scoped to one workspace + one space. Derived from the verified
 * invocation the console attached to this call.
 */
export interface Scope {
  workspaceId: string;
  spaceId: string;
  /** Stable actor id recorded on writes: `user:<id>` or `agent:<id>`. */
  actor: string;
  userId: string | null;
}

/** The active space: the first selected one, or "default" when the actor may see all spaces. */
export const spaceOf = (invocation: PluginInvocation): string =>
  invocation.actor.spaceFilter.kind === "all" ? "default" : invocation.actor.spaceFilter.ids[0];

/** Every space the actor may read (used by federated search). */
export const spacesOf = (invocation: PluginInvocation): string[] =>
  invocation.actor.spaceFilter.kind === "all" || invocation.actor.spaceFilter.ids.length === 0 ? ["default"] : [...invocation.actor.spaceFilter.ids];

export const actorOf = (invocation: PluginInvocation): string =>
  invocation.actor.kind === "automation" ? `agent:${invocation.actor.userId ?? "unknown"}` : `user:${invocation.actor.userId ?? "unknown"}`;

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  spaceId: spaceOf(invocation),
  actor: actorOf(invocation),
  userId: invocation.actor.userId,
});

export const scope = Effect.map(CurrentInvocation, scopeOf);
