import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ConsoleDatabase } from "../db/schema.js";
import { getShellPreference, isShellPreferenceKey, setShellPreference, shellPreferenceError, shellPreferenceValueError } from "./console-store.js";

/** The subset of the console identity these routes read. */
export type PreferenceIdentity = { user: { id: string }; memberships: { workspace_id: string }[] };

/** Console shell preferences (e.g. sidebar favourites). Scoped to the signed-in user inside one workspace, so the setting
 *  follows them across devices. Any member of a workspace may read and write their own preferences; nobody can reach another
 *  user's row through this API because the user id always comes from the session. */
export function registerShellPreferences(
  app: FastifyInstance,
  deps: {
    db: ConsoleDatabase;
    user: (req: FastifyRequest, reply: FastifyReply) => Promise<PreferenceIdentity | null>;
    jsonBody: (req: FastifyRequest) => any;
  },
) {
  const { db, user, jsonBody } = deps;
  app.get("/api/preferences/:key", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const key = (req.params as any).key as string;
    if (!isShellPreferenceKey(key)) return reply.code(404).send({ error: "not_found" });
    const workspaceId = String((req.query as any).workspaceId ?? "");
    if (!identity.memberships.some((m) => m.workspace_id === workspaceId)) return reply.code(403).send({ error: "workspace_forbidden" });
    reply.header("cache-control", "no-store");
    return { key, workspaceId, value: (await getShellPreference(db, identity.user.id, workspaceId, key)) ?? null };
  });
  app.put("/api/preferences/:key", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const key = (req.params as any).key as string;
    if (!isShellPreferenceKey(key)) return reply.code(404).send({ error: "not_found" });
    const body = jsonBody(req) as { workspaceId?: unknown; value?: unknown };
    const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : "";
    if (!identity.memberships.some((m) => m.workspace_id === workspaceId)) return reply.code(403).send({ error: "workspace_forbidden" });
    const invalid = shellPreferenceValueError(key, body.value) ?? shellPreferenceError(key, body.value);
    if (invalid) return reply.code(400).send({ error: "invalid_preference", message: invalid });
    const value = await setShellPreference(db, identity.user.id, workspaceId, key, body.value);
    return { key, workspaceId, value };
  });
}
