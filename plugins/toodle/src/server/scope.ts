import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { userActor, type Actor } from "../shared/actors.js";

/**
 * Chat scope derived from the verified invocation the console attached to this call.
 *
 * Sessions act as themselves (user actor); workspace API keys act as their bound bot.
 * Space visibility follows the platform contract: an empty/all filter means access to
 * every Space of the workspace.
 */
export interface Scope {
  workspaceId: string;
  /** True when the actor may act in every Space of the workspace. */
  allSpaces: boolean;
  /** When `allSpaces` is false: the Spaces the actor may act in. */
  spaceIds: string[];
  /** `session` (console user) or `apiKey` (agent). */
  kind: "session" | "apiKey";
  userId: string | null;
}

export const scopeOf = (invocation: PluginInvocation): Scope => ({
  workspaceId: invocation.actor.workspaceId,
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
  kind: invocation.actor.kind === "automation" ? "apiKey" : "session",
  userId: invocation.actor.userId,
});

export const scope = Effect.map(CurrentInvocation, scopeOf);

/** Whether the actor may act in `spaceId` (null = workspace-wide, always allowed). */
export const allowsSpace = (sc: Scope, spaceId: string | null): boolean => spaceId === null || sc.allSpaces || sc.spaceIds.includes(spaceId);

/** Resolve the chat actor for an invocation: the session user or the bot bound to the API key (auto-provisioned). */
export const actorFor = (sc: Scope, botId: string | null): Actor =>
  sc.kind === "session" ? userActor(sc.userId ?? "unknown") : { type: "bot", id: botId ?? "anonymous-agent" };
