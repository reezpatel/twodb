import { Effect } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { engageError } from "./errors.js";

export interface EngageScope {
  workspaceId: string;
  userId: string;
  allSpaces: boolean;
  spaceIds: readonly string[];
}

export const scope = Effect.map(CurrentInvocation, (invocation): EngageScope => ({
  workspaceId: invocation.actor.workspaceId,
  userId: invocation.actor.userId ?? "",
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
}));

export const allowsSpace = (value: EngageScope, spaceId: string) => value.allSpaces || value.spaceIds.includes(spaceId);

export const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    if (!invocation.actor.spaceFilter.allows(spaceId)) return yield* engageError("space_forbidden", "Selected Space is not active");
    const host = yield* PluginClient;
    if (!(yield* host.spaces.validate(spaceId))) return yield* engageError("space_forbidden", "Space is not a member of the active workspace");
    return spaceId;
  });
