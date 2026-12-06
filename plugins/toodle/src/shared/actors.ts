/**
 * Actor model: humans are `user:<userId>`, agents/bots are `bot:<botId>` rows
 * in the workspace-local `bot` registry. Shared by server + UI.
 */

export type Actor = { type: "user" | "bot"; id: string };

export const userActor = (id: string): Actor => ({ type: "user", id });
export const botActor = (id: string): Actor => ({ type: "bot", id });

/** Stable string form stored in reaction.actor_id / pin.pinned_by / dm keys. */
export const actorKey = (a: Actor): string => `${a.type}:${a.id}`;

export function parseActorKey(key: string): Actor {
  const [type, ...rest] = key.split(":");
  return { type: type === "bot" ? "bot" : "user", id: rest.join(":") };
}
