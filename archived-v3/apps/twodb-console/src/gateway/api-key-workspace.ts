import type { FastifyInstance } from "fastify";
import type { ConsoleDatabase } from "../db/schema.js";
import { ApiKeyService, presentedKey } from "./api-keys.js";

/** Lets an API-key-only client discover its immutable, single-workspace scope. */
export async function registerApiKeyWorkspace(app: FastifyInstance, deps: { db: ConsoleDatabase; apiKeys: ApiKeyService }) {
  app.get("/api/api-key/workspace", async (req, reply) => {
    const key = await deps.apiKeys.authenticate(presentedKey(req.headers));
    if (!key) {
      reply.header("www-authenticate", 'Bearer realm="twodb"');
      return reply.code(401).header("cache-control", "no-store").send({ error: { code: "invalid_api_key", message: "Missing or invalid API key" } });
    }
    const workspace = await deps.db.selectFrom("workspace").select(["id", "name"]).where("id", "=", key.workspaceId).executeTakeFirst();
    if (!workspace) return reply.code(403).header("cache-control", "no-store").send({ error: { code: "workspace_forbidden", message: "The API key's workspace is unavailable" } });
    return reply.header("cache-control", "no-store").send({ workspace, pluginIds: key.pluginIds, spaceIds: key.spaceIds });
  });
}

