import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ConsoleDatabase } from "../db/schema.js";
import { ApiKeyService } from "../gateway/api-keys.js";
import { randomId } from "../crypto.js";
import { ExtensionAuthError, ExtensionAuthRateLimit, ExtensionAuthService, extensionRedirectUri, pkceChallenge } from "../identity/extension-auth.js";

/** Routes for the root `extension/` Chrome client. The browser never receives a Console session cookie. */
export async function registerExtensionAuth(
  app: FastifyInstance,
  deps: {
    db: ConsoleDatabase;
    apiKeys: ApiKeyService;
    user: (req: FastifyRequest, reply: FastifyReply) => Promise<any>;
    workspaceAdmin: (req: FastifyRequest, reply: FastifyReply, workspaceId: string | undefined) => Promise<any>;
  },
) {
  const service = new ExtensionAuthService(deps.db);
  const limiter = new ExtensionAuthRateLimit();
  const allowed = () => (process.env.TWODB_EXTENSION_REDIRECT_URIS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  const extensionId = () => { const id = process.env.TWODB_EXTENSION_ID?.trim(); return id && /^[a-p]{32}$/.test(id) ? id : undefined; };
  const json = (req: FastifyRequest): Record<string, unknown> => {
    try { const value = typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : req.body; return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
    catch { throw new ExtensionAuthError("invalid_request", "Request body must be a JSON object"); }
  };
  const query = (req: FastifyRequest) => (req.query ?? {}) as Record<string, unknown>;
  const sendError = (reply: FastifyReply, error: unknown) => {
    const auth = error instanceof ExtensionAuthError ? error : new ExtensionAuthError("server_error", "Unable to complete extension authorization", 500);
    return reply.code(auth.status).header("cache-control", "no-store").send({ error: auth.code, error_description: auth.message });
  };

  app.get("/api/extension-auth/config", async (_req, reply) => {
    return reply.header("cache-control", "no-store").send({ redirectUris: allowed(), pluginId: "inkeep", adminRequired: true });
  });

  app.get("/api/extension-auth/workspaces", async (req, reply) => {
    if (!limiter.check(`list:${req.ip}`)) return reply.code(429).send({ error: "rate_limited" });
    const identity = await deps.user(req, reply);
    if (!identity) return;
    try {
      extensionRedirectUri(query(req).redirect_uri, allowed(), extensionId());
      pkceChallenge(query(req).code_challenge);
      const workspaces = identity.memberships.filter((membership: any) => ["owner", "admin"].includes(membership.role));
      return { workspaces, adminRequired: true };
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.get("/api/extension-auth/validate", async (req, reply) => {
    if (!limiter.check(`validate:${req.ip}`)) return reply.code(429).send({ error: "rate_limited" });
    const identity = await deps.user(req, reply);
    if (!identity) return;
    try {
      const redirectUri = extensionRedirectUri(query(req).redirect_uri, allowed(), extensionId());
      pkceChallenge(query(req).code_challenge);
      const installed = await deps.db.selectFrom("installed_plugin").select("id").where("id", "=", "inkeep").executeTakeFirst();
      if (!installed) throw new ExtensionAuthError("inkeep_not_installed", "Install Inkeep before connecting the extension", 409);
      return reply.header("cache-control", "no-store").send({ ok: true, redirectUri });
    } catch (error) { return sendError(reply, error); }
  });

  app.post("/api/extension-auth/authorize", async (req, reply) => {
    if (!limiter.check(`authorize:${req.ip}`)) return reply.code(429).header("retry-after", "900").send({ error: "rate_limited" });
    const body = json(req);
    const identity = await deps.workspaceAdmin(req, reply, typeof body.workspaceId === "string" ? body.workspaceId : undefined);
    if (!identity) return;
    try {
      const redirectUri = extensionRedirectUri(body.redirectUri, allowed(), extensionId());
      const codeChallenge = pkceChallenge(body.codeChallenge);
      const clientName = typeof body.clientName === "string" ? body.clientName.trim().slice(0, 100) : "";
      if (!clientName) throw new ExtensionAuthError("invalid_request", "A device name is required");
      const granted = await service.authorize({ redirectUri, codeChallenge, workspaceId: String(body.workspaceId), userId: identity.user.id, clientName });
      await deps.db.insertInto("audit_event").values({
        id: randomId(), actor_user_id: identity.user.id, plugin_id: "inkeep", action: "extension.authorization.created",
        metadata_json: JSON.stringify({ workspaceId: body.workspaceId, grantId: granted.id, clientName }), created_at: new Date().toISOString(),
      }).execute();
      const redirect = new URL(redirectUri);
      redirect.searchParams.set("code", granted.code);
      return reply.header("cache-control", "no-store").send({ redirectUri: redirect.toString() });
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.post("/api/extension-auth/exchange", async (req, reply) => {
    if (!limiter.check(`exchange:${req.ip}`)) return reply.code(429).header("retry-after", "900").send({ error: "rate_limited" });
    let consumed: Awaited<ReturnType<ExtensionAuthService["exchange"]>> | undefined;
    try {
      const body = json(req);
      consumed = await service.exchange({ code: body.code, codeVerifier: body.codeVerifier });
      const membership = await deps.db.selectFrom("workspace_member").select("role").where("workspace_id", "=", consumed.grant.workspace_id).where("user_id", "=", consumed.grant.user_id).executeTakeFirst();
      if (!membership || !["owner", "admin"].includes(membership.role)) {
        await deps.db.insertInto("audit_event").values({
          id: randomId(), actor_user_id: consumed.grant.user_id, plugin_id: "inkeep", action: "extension.authorization.denied",
          metadata_json: JSON.stringify({ workspaceId: consumed.grant.workspace_id, grantId: consumed.grant.id, reason: "membership_revoked" }), created_at: new Date().toISOString(),
        }).execute();
        throw new ExtensionAuthError("access_denied", "Workspace owner or administrator access is required", 403);
      }
      const created = await deps.apiKeys.create({ workspaceId: consumed.grant.workspace_id, name: consumed.grant.client_name, createdBy: consumed.grant.user_id, pluginIds: ["inkeep"] });
      await deps.db.insertInto("audit_event").values({
        id: randomId(), actor_user_id: consumed.grant.user_id, plugin_id: "inkeep", action: "extension.authorization.exchanged",
        metadata_json: JSON.stringify({ workspaceId: consumed.grant.workspace_id, grantId: consumed.grant.id, apiKeyId: created.record.id }), created_at: new Date().toISOString(),
      }).execute();
      return reply.header("cache-control", "no-store").header("pragma", "no-cache").send({
        apiKey: created.key,
        workspace: { id: consumed.workspace.id, name: consumed.workspace.name },
        user: { id: consumed.user.id, name: consumed.user.name },
      });
    } catch (error) {
      if (!(error instanceof ExtensionAuthError)) console.error("Extension key exchange failed", error);
      return sendError(reply, error);
    }
  });


}
