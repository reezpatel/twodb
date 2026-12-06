import { Effect, Layer } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/**
 * TwoDrive is workspace-scoped: storage backends, virtual storages and their entries belong to a workspace, not
 * to a Space (the legacy app modelled it the same way). Everything is derived from the verified invocation the
 * console attached to this call — never from the payload.
 */
export interface Scope {
  workspaceId: string;
  /** Stable actor id recorded on writes: `user:<id>` or `agent:<id>`. */
  actor: string;
  userId: string | null;
}

export const actorOf = (invocation: PluginInvocation): string =>
  invocation.actor.kind === "automation" ? `agent:${invocation.actor.userId ?? "unknown"}` : `user:${invocation.actor.userId ?? "unknown"}`;

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  actor: actorOf(invocation),
  userId: invocation.actor.userId,
});

export const scope = Effect.map(CurrentInvocation, scopeOf);

/** The installed plugin id (from the bootstrap) — used to build gateway URLs, which are keyed by it. */
export class PluginId extends Effect.Tag("@twodb/plugin-twodrive/PluginId")<PluginId, string>() {}

export const pluginIdLayer = (id: string) => Layer.succeed(PluginId, id);
