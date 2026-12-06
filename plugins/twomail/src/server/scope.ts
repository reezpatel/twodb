import { Effect } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { mailError } from "./errors.js";

export interface MailScope {
  workspaceId: string;
  allSpaces: boolean;
  spaceIds: readonly string[];
}

export const scope = Effect.map(CurrentInvocation, (invocation): MailScope => ({
  workspaceId: invocation.actor.workspaceId,
  allSpaces: invocation.actor.spaceFilter.kind === "all",
  spaceIds: invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids],
}));

/** Both checks matter: the Space must be active for this invocation and belong to its workspace. */
export const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    if (!invocation.actor.spaceFilter.allows(spaceId)) return yield* mailError("space_forbidden", "Selected Space is not active");
    const host = yield* PluginClient;
    if (!(yield* host.spaces.validate(spaceId))) return yield* mailError("space_forbidden", "Space is not a member of the active workspace");
    return spaceId;
  });
