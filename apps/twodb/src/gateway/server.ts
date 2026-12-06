import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import * as fs from "node:fs/promises";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Kysely } from "kysely";
import type { ControlPlaneDb } from "../db/sqlite.js";
import { createRegistryRepo } from "../db/registry.js";
import { setupAuth } from "../auth/index.js";
import type { TwoDbConfig } from "../config.js";
import { decryptSecret, encryptSecret } from "../db/provisioning.js";
import { toWebRequest, sendWebResponse } from "./web-request.js";
import { proxyToApp } from "./proxy.js";
import { isInternalPath } from "./ws-paths.js";
import { createOAuthFlow, OAuthError, isAllowedRedirect } from "../auth/oauth.js";
import { createCliAuthFlow } from "../auth/cli-auth.js";
import { registerWsPassthrough } from "./ws-passthrough.js";
import { federatedSearch } from "./federated-search.js";
import { createHostRouter, isRootDomainOrigin } from "./host-routing.js";
import {
  ACT_SCOPE,
  deriveSigningKey,
  signServiceToken,
  looksLikeServiceToken,
  verifyServiceToken,
  ServiceTokenError,
} from "@twodb/core-platform/service-token";
import { pushSubscriptionBody, nativeDeviceBody } from "@twodb/core-notify";
import { registerNativeDevice, unregisterNativeDevice } from "../notify/native-push.js";
import { createNotifyService } from "../notify/service.js";
import { ulid } from "ulid";
import { APP_CATALOG, getCatalogEntry } from "../orchestrator/catalog.js";
import {
  installApp,
  startApp,
  stopApp,
  restartApp,
  upgradeApp,
  removeApp,
  getContainerStatus,
  issueApiToken,
  rotateAppToken,
  provisionDatabase,
} from "../orchestrator/install.js";

// apps/twodb/src/gateway/server.ts -> repo root
const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

declare module "fastify" {
  interface FastifyRequest {
    /** Result of screening x-twodb-app / x-twodb-token in the gateway's onRequest hook. */
    callerApp: { slug: string | null; verified: boolean; kind: "managed" | "api" | null };
  }
}

export async function buildServer(db: Kysely<ControlPlaneDb>, config: TwoDbConfig) {
  // Fastify must rewrite before route lookup; an onRequest hook is too late.
  // The same resolver is also used by the raw WebSocket upgrade bridge below.
  const routeHost = createHostRouter(config);
  // Request bodies are buffered here before proxying; 4 GB default (TwoPager zip uploads are capped separately by its MAX_ZIP_MB).
  const bodyLimit = Math.max(1, Number(process.env.TWODB_BODY_LIMIT_MB ?? 4096)) * 1024 * 1024;
  const app = Fastify({ logger: true, rewriteUrl: routeHost, bodyLimit });
  await app.register(cors, {
    // Trusted origins + app webapps allowed to run "Login with TwoDB" (same rule as the redirect check).
    origin: (origin, cb) =>
      cb(null, !origin || config.AUTH_TRUSTED_ORIGINS.includes(origin) || isRootDomainOrigin(origin, config.ROOT_DOMAIN) || isAllowedRedirect(origin, config)),
    credentials: true,
  });

  // Preserve non-JSON request bodies as raw Buffers so the proxy can
  // forward them byte-for-byte — Fastify's default 415s unknown content
  // types, and JSON bodies get re-serialized in toWebRequest either way.
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  const registry = createRegistryRepo(db);
  const { resolveContext, authEngine, workspacePlatform } = setupAuth(db, config);

  // Cross-app notifications: TwoDB owns the inbox + push subscriptions.
  const appBaseUrl = (slug: string): string => {
    const tpl = config.TWODB_APP_URL_TEMPLATE;
    if (tpl) return tpl.replace("{slug}", slug).replace(/\/+$/, "");
    return `${config.AUTH_BASE_URL.replace(/\/+$/, "")}/apps/${slug}`;
  };
  const notify = createNotifyService(db, config, { appBaseUrl });

  // --- Cross-app notifications ------------------------------------------------
  // Apps send (app-token verified); users read/manage their inbox and register
  // push subscriptions with their own session.

  /** POST /apps/twodb/api/notify/send — create a notification for a user. Caller app is verified. */
  app.post("/apps/twodb/api/notify/send", async (req, reply) => {
    if (!req.callerApp?.verified || !req.callerApp.slug) {
      return reply.code(401).send({ error: "app authentication required" });
    }
    try {
      return await notify.send(req.callerApp.slug, req.body);
    } catch (err) {
      if ((err as { name?: string }).name === "ZodError") return reply.code(400).send({ error: String(err) });
      throw err;
    }
  });

  /** GET /apps/twodb/api/notify/notifications?app=<slug> — the caller's inbox, newest first. */
  app.get("/apps/twodb/api/notify/notifications", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const q = req.query as { app?: string; limit?: string };
    let query = db
      .selectFrom("notification")
      .selectAll()
      .where("user_id", "=", ctx.userId)
      .orderBy("created_at", "desc")
      .limit(Math.min(Number(q.limit ?? 50) || 50, 200));
    if (q.app) query = query.where("app", "=", q.app);
    const rows = await query.execute();
    const unread = await db
      .selectFrom("notification")
      .where("user_id", "=", ctx.userId)
      .where("read_at", "is", null)
      .select((eb) => eb.fn.countAll().as("n"))
      .executeTakeFirst();
    return {
      notifications: rows.map((r) => ({
        id: r.id,
        app: r.app,
        kind: r.kind,
        title: r.title,
        body: r.body,
        deepLink: r.deep_link,
        readAt: r.read_at,
        createdAt: r.created_at,
      })),
      unread: Number((unread as { n?: unknown } | undefined)?.n ?? 0),
    };
  });

  /** POST /apps/twodb/api/notify/notifications/:id/read — mark one read. */
  app.post("/apps/twodb/api/notify/notifications/:id/read", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const { id } = req.params as { id: string };
    await db
      .updateTable("notification")
      .set({ read_at: new Date().toISOString() })
      .where("id", "=", id)
      .where("user_id", "=", ctx.userId)
      .where("read_at", "is", null)
      .execute();
    return { ok: true };
  });

  /** POST /apps/twodb/api/notify/read-all — mark the whole inbox read. */
  app.post("/apps/twodb/api/notify/read-all", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    await db.updateTable("notification").set({ read_at: new Date().toISOString() }).where("user_id", "=", ctx.userId).where("read_at", "is", null).execute();
    return { ok: true };
  });

  /** The public VAPID key the webapp needs to subscribe to push. Public by design. */
  app.get("/apps/twodb/api/notify/push-key", async (_req, reply) => {
    const key = notify.vapidPublicKey();
    if (!key) return reply.code(503).send({ error: "push not configured" });
    return { key };
  });

  /** Register a Web Push subscription for the signed-in user, for the given app. */
  app.post("/apps/twodb/api/notify/push-subscriptions", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const body = pushSubscriptionBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "invalid subscription" });
    const { app: appSlug } = req.query as { app?: string };
    if (!appSlug) return reply.code(400).send({ error: "app is required" });
    const s = body.data;
    // Endpoint is the dedupe key: a re-subscription (key rotation) updates in place.
    await db
      .insertInto("push_subscription")
      .values({
        id: `ps_${ulid()}`,
        user_id: ctx.userId,
        endpoint: s.endpoint,
        p256dh: s.keys.p256dh,
        auth: s.keys.auth,
        app: appSlug,
        device_label: s.deviceLabel ?? null,
        created_at: new Date().toISOString(),
      })
      .onConflict((oc) =>
        oc.column("endpoint").doUpdateSet({
          user_id: ctx.userId!,
          p256dh: s.keys.p256dh,
          auth: s.keys.auth,
          app: appSlug,
          device_label: s.deviceLabel ?? null,
        }),
      )
      .execute();
    return { ok: true };
  });

  /** Remove a subscription (user signed out / notifications disabled). */
  app.delete("/apps/twodb/api/notify/push-subscriptions", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const { endpoint } = req.body as { endpoint?: string };
    if (!endpoint) return reply.code(400).send({ error: "endpoint is required" });
    await db.deleteFrom("push_subscription").where("endpoint", "=", endpoint).where("user_id", "=", ctx.userId).execute();
    return { ok: true };
  });

  /** Native FCM registration for Tauri Android; Web Push remains independent. */
  app.put("/apps/twodb/api/notify/native-devices", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session" || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const { app: appSlug } = req.query as { app?: string };
    if (appSlug !== "twochat") return reply.code(400).send({ error: "unsupported app" });
    const parsed = nativeDeviceBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid native device" });
    try {
      return await registerNativeDevice(db, ctx.userId, appSlug, parsed.data);
    } catch {
      return reply.code(409).send({ error: "device_registered_to_another_user" });
    }
  });
  app.delete("/apps/twodb/api/notify/native-devices", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session" || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const parsed = nativeDeviceBody.pick({ token: true }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid native device" });
    await unregisterNativeDevice(db, ctx.userId, parsed.data.token);
    return { ok: true };
  });

  // --- Identity: better-auth owns everything under /api/auth/* -----------
  app.all("/api/auth/*", async (req, reply) => {
    const response = await authEngine.handler(toWebRequest(req));
    await sendWebResponse(reply, response);
  });

  // --- "Login with TwoDB" (authorization code + PKCE; see auth/oauth.ts) ----
  const oauth = createOAuthFlow(db, config);

  /** Called by the TwoDB webapp's /authorize page, with the user's own session. Returns where to send the browser. */
  app.post("/registry/oauth/authorize", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session" || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const b = (req.body ?? {}) as { redirectUri?: string; codeChallenge?: string; state?: string };
    if (!b.redirectUri || !b.codeChallenge) return reply.code(400).send({ error: "redirectUri and codeChallenge are required" });
    try {
      return await oauth.authorize({ userId: ctx.userId, redirectUri: b.redirectUri, codeChallenge: b.codeChallenge, state: b.state });
    } catch (err) {
      if (err instanceof OAuthError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  /** Mints a gateway Bearer token from the caller's current better-auth cookie
   *  session. Webapps fetch this once at load (same-origin, cookie rides along)
   *  and keep the token in memory only — never persisted — then send it as
   *  `Authorization: Bearer` on every gateway call (fetch + WS ?access_token=).
   *  This is the single per-login token every app + the gateway validate. */
  // --- `twodb auth` CLI login (consent + API-key mint; see auth/cli-auth.ts) ----
  const cliAuth = createCliAuthFlow(db, config, {
    issueApiKey: async (userId, name) => {
      const workspaceId = (await workspacePlatform.listWorkspacesForUser(userId))[0]?.id;
      if (!workspaceId) throw new Error("user has no workspace");
      const issued = await workspacePlatform.issueApiKey(workspaceId, userId, name);
      const userName = await (db as any)
        .selectFrom("user")
        .select("name")
        .where("id", "=", userId)
        .executeTakeFirst()
        .then((r: { name: string } | undefined) => r?.name ?? null)
        .catch(() => null);
      const workspaceName = await (db as any)
        .selectFrom("workspace")
        .select("name")
        .where("id", "=", workspaceId)
        .executeTakeFirst()
        .then((r: { name: string } | undefined) => r?.name ?? null)
        .catch(() => null);
      return { rawKey: issued.rawKey, workspaceId, workspaceName, userName };
    },
  });

  /** Consent step (called by the TwoDB webapp /cli-auth page with the user's own session): mints a one-time code and returns where to send the browser. */
  app.post("/cli/authorize", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session" || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    const b = (req.body ?? {}) as { redirectUri?: string; codeChallenge?: string; name?: string };
    if (!b.redirectUri || !b.codeChallenge) return reply.code(400).send({ error: "redirectUri and codeChallenge are required" });
    try {
      return await cliAuth.authorize({ userId: ctx.userId, redirectUri: b.redirectUri, codeChallenge: b.codeChallenge, keyName: b.name ?? "twodb-cli" });
    } catch (err) {
      if (err instanceof OAuthError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  /** CLI-side exchange: code + PKCE verifier → workspace API key (raw key returned exactly once). */
  app.post("/cli/exchange", async (req, reply) => {
    const b = (req.body ?? {}) as { code?: string; codeVerifier?: string };
    if (!b.code || !b.codeVerifier) return reply.code(400).send({ error: "code and codeVerifier are required" });
    try {
      return await cliAuth.exchange({ code: b.code, codeVerifier: b.codeVerifier });
    } catch (err) {
      if (err instanceof OAuthError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  app.get("/auth/gateway-token", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any)).catch(() => null);
    if (!ctx || ctx.kind !== "session" || !ctx.userId) return reply.code(401).send({ error: "unauthorized" });
    reply.header("cache-control", "no-store");
    const authCtx = await authEngine.$context;
    const ttl = config.TWODB_APP_SESSION_DAYS * 24 * 60 * 60;
    const session = await authCtx.internalAdapter.createSession(ctx.userId, false, {
      expiresAt: new Date(Date.now() + ttl * 1000),
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 200),
      ipAddress: req.ip,
    });
    if (!session) return reply.code(500).send({ error: "could not create session" });
    return { tokenType: "Bearer", accessToken: session.token, expiresAt: session.expiresAt };
  });

  /** Public (PKCE is the proof): exchanges the code for a session token usable as `Authorization: Bearer`. */
  app.post("/registry/oauth/token", async (req, reply) => {
    const b = (req.body ?? {}) as { code?: string; codeVerifier?: string; redirectUri?: string };
    if (!b.code || !b.codeVerifier || !b.redirectUri) return reply.code(400).send({ error: "code, codeVerifier and redirectUri are required" });
    reply.header("cache-control", "no-store");
    try {
      const { userId } = await oauth.redeem({ code: b.code, codeVerifier: b.codeVerifier, redirectUri: b.redirectUri });
      const authCtx = await authEngine.$context;
      const ttl = config.TWODB_APP_SESSION_DAYS * 24 * 60 * 60;
      const session = await authCtx.internalAdapter.createSession(userId, false, {
        expiresAt: new Date(Date.now() + ttl * 1000),
        userAgent: String(req.headers["user-agent"] ?? "").slice(0, 200),
        ipAddress: req.ip,
      });
      if (!session) return reply.code(500).send({ error: "could not create session" });
      return { tokenType: "Bearer", accessToken: session.token, expiresAt: session.expiresAt };
    } catch (err) {
      if (err instanceof OAuthError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // --- Caller-app identity (x-twodb-app + x-twodb-token) ----------------
  // Every request is screened here, BEFORE routing: the token header is
  // always removed (it never travels further than this hook), and the result
  // is recorded as `x-gateway-verified: true|false` — an inbound value of
  // that header is never trusted. Registry endpoints below read
  // `req.callerApp`; the proxy forwards `x-gateway-verified` (+ `x-twodb-app`
  // when verified) to the target app.
  app.decorateRequest("callerApp", null as any);
  // EventSource can't set headers either: for GET, promote ?access_token= (what the webapp lib
  // appends) to Authorization and strip it from the URL so it is never forwarded or logged downstream.
  app.addHook("onRequest", async (req) => {
    if (req.method !== "GET" || !req.url.includes("access_token=")) return;
    const u = new URL(req.url, "http://internal");
    const t = u.searchParams.get("access_token");
    if (!t) return;
    u.searchParams.delete("access_token");
    if (!req.headers.authorization && !req.headers["x-api-key"]) req.headers.authorization = `Bearer ${t}`;
    req.raw.url = u.pathname + u.search;
  });
  app.addHook("onRequest", async (req) => {
    const slug = (req.headers["x-twodb-app"] as string | undefined)?.trim() || null;
    const token = (req.headers["x-twodb-token"] as string | undefined)?.trim() || null;
    delete req.headers["x-twodb-token"];
    delete req.headers["x-gateway-verified"];
    let verified: { kind: "managed" | "api" } | null = null;
    if (slug && token) verified = await registry.verifyToken(slug, token).catch(() => null);
    req.callerApp = { slug, verified: Boolean(verified), kind: verified?.kind ?? null };
    req.headers["x-gateway-verified"] = verified ? "true" : "false";
  });

  // --- User vs machine requests -------------------------------------------
  // Anything under an `internal` path segment is user-session only: API keys
  // and app tokens are rejected with 403, anonymous callers with 401.
  app.addHook("onRequest", async (req, reply) => {
    if (!isInternalPath(new URL(req.url, "http://internal").pathname)) return;
    const ctx = await resolveContext(new Headers(req.headers as any)).catch(() => null);
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    if (ctx.kind !== "session") {
      return reply.code(403).send({ error: "internal endpoints require an interactive user session — API keys and app tokens are not accepted" });
    }
  });

  const secretMatches = (presented: unknown): boolean => {
    const expected = config.TWODB_REGISTRATION_SECRET;
    if (!expected || typeof presented !== "string") return false;
    const a = createHash("sha256").update(presented).digest();
    const b = createHash("sha256").update(expected).digest();
    return timingSafeEqual(a, b);
  };

  const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

  /**
   * App-initiated registration — the only way an app becomes known to the
   * gateway (managed containers do exactly the same thing with the token
   * TwoDB injected). Authenticates either with a live app token for the
   * slug (re-register after restart) or with the shared
   * TWODB_REGISTRATION_SECRET (header x-twodb-registration-secret), in which
   * case a fresh 30-day token is minted and returned — store it, send it as
   * `x-twodb-token`.
   */
  app.post("/registry/register", async (req, reply) => {
    const body = (req.body ?? {}) as {
      slug?: string;
      name?: string;
      version?: string;
      httpUrl?: string;
      socketPath?: string;
      capabilities?: string[];
      manifest?: unknown;
      cli?: unknown;
    };
    const slug = body.slug?.trim().toLowerCase();
    if (!slug || !SLUG_RE.test(slug) || slug === "twodb") return reply.code(400).send({ error: "slug must be kebab-case and not reserved" });
    if (!body.httpUrl || !/^https?:\/\//.test(body.httpUrl)) return reply.code(400).send({ error: "httpUrl must be an http(s) URL" });

    let issued: { token: string; expiresAt: string | null } | null = null;
    const tokenOk = req.callerApp.verified && req.callerApp.slug === slug;
    if (!tokenOk) {
      if (!secretMatches(req.headers["x-twodb-registration-secret"])) {
        return reply.code(401).send({ error: "invalid or missing app token / registration secret" });
      }
      const t = await issueApiToken(slug, { registry, config });
      issued = { token: t.appToken, expiresAt: t.expiresAt };
    }

    const { created } = await registry.registerApp({
      slug,
      name: body.name,
      version: body.version,
      httpUrl: body.httpUrl,
      socketPath: body.socketPath,
      capabilities: body.capabilities,
      manifestJson: body.manifest,
      cliJson: body.cli,
      hostId: config.TWODB_HOST_ID,
    });
    return { ok: true, created, ...(issued ? { token: issued.token, expiresAt: issued.expiresAt } : {}) };
  });

  /** Heartbeat: apps ping every ~10s; the control plane marks an app inactive after TWODB_HEARTBEAT_TIMEOUT_MS (30s) of silence. */
  app.post("/registry/ping", async (req, reply) => {
    if (!req.callerApp.verified || !req.callerApp.slug) return reply.code(401).send({ error: "invalid app token" });
    const known = await registry.ping(req.callerApp.slug);
    if (!known) return reply.code(404).send({ error: "app not registered — call /registry/register" });
    return { ok: true, pong: true, intervalMs: 10_000, timeoutMs: config.TWODB_HEARTBEAT_TIMEOUT_MS };
  });

  // --- Service tokens (app → app, on behalf of a workspace) ---------------
  // The control plane signs short-lived EdDSA JWTs; receivers trust the workspace id inside them
  // because we signed it. The key is derived from AUTH_SECRET, so every instance agrees and
  // there is nothing extra to store.
  const serviceKey = deriveSigningKey(config.AUTH_SECRET);
  const SVC_SCOPE_RE = /^[a-z0-9][a-z0-9._-]*$/;
  /** `caller>target` pairs allowed to act in a workspace (scope gateway.act). Checked at issue time AND at use time. */
  const actGrants = new Set(
    config.TWODB_SERVICE_ACT_GRANTS.split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  /** A grant is `caller>target`, or `caller>*` for a trusted platform app (e.g. toolkit) that may act toward every app. */
  const actAllowed = (caller: string, target: string) => actGrants.has(`${caller}>${target}`) || actGrants.has(`${caller}>*`);

  /** Public keys receivers use to verify service tokens. Public by design. */
  app.get("/registry/jwks", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=300");
    return { keys: [serviceKey.jwk] };
  });

  /**
   * An authenticated app (its app token) asks for a token addressed to another app, for one
   * workspace. `scopes` are the message types it intends to send; receivers check them.
   */
  app.post("/registry/service-token", async (req, reply) => {
    const caller = req.callerApp.slug;
    if (!req.callerApp.verified || !caller) return reply.code(401).send({ error: "invalid app token" });
    const b = (req.body ?? {}) as { workspaceId?: string; audience?: string; scopes?: string[]; act?: { type?: string; id?: string } };
    const audience = b.audience?.trim().toLowerCase();
    if (!b.workspaceId || typeof b.workspaceId !== "string") return reply.code(400).send({ error: "workspaceId is required" });
    if (!audience || !SLUG_RE.test(audience)) return reply.code(400).send({ error: "audience must be an app slug" });
    if (!(await registry.getApp(audience))) return reply.code(404).send({ error: `app "${audience}" is not registered` });
    const scopes = (b.scopes ?? []).filter((s) => typeof s === "string" && SVC_SCOPE_RE.test(s)).slice(0, 32);
    if (scopes.includes(ACT_SCOPE) && !actAllowed(caller, audience)) {
      return reply.code(403).send({ error: `app "${caller}" may not act in a workspace toward "${audience}"` });
    }
    const act = b.act?.type && b.act.id ? { type: String(b.act.type).slice(0, 20), id: String(b.act.id).slice(0, 80) } : undefined;
    const { token, claims } = signServiceToken(serviceKey, { sub: caller, aud: audience, wid: b.workspaceId, scp: scopes, act });
    reply.header("cache-control", "no-store");
    return { token, expiresAt: new Date(claims.exp * 1000).toISOString() };
  });

  /**
   * Runtime config for an authenticated app: its Postgres schema/role/
   * connection string, its S3 location and its stable data key. This is what
   * `twodb-core` calls on boot — apps carry no DATABASE_URL / S3 env.
   * Connection host: containers (managed token) get the docker-network
   * form; everything else gets the admin URL's own host:port.
   */
  app.get("/registry/config", async (req, reply) => {
    const slug = req.callerApp.slug;
    if (!req.callerApp.verified || !slug) return reply.code(401).send({ error: "invalid app token" });
    const row = await registry.getApp(slug);
    if (!row) return reply.code(404).send({ error: `"${slug}" is not registered` });

    let containerUrl: string | null = null;
    if (row.pg_connection_string_encrypted && row.pg_schema && row.pg_role) {
      try {
        containerUrl = decryptSecret(row.pg_connection_string_encrypted, config.AUTH_SECRET);
      } catch {
        app.log.warn({ slug }, "stored credentials failed to decrypt — re-provisioning");
      }
    }
    // Ensure the app's Postgres role + schema + grants exist on EVERY config fetch (idempotent: creates only what is
    // missing, and keeps the stored role password, so valid credentials never change). This self-heals a wiped/restored
    // database or a role created without ownership. If the admin connection is down but we hold stored credentials,
    // carry on with them rather than blocking the app's boot.
    let schema = row.pg_schema;
    let role = row.pg_role;
    try {
      const p = await provisionDatabase(slug, { registry, config });
      containerUrl = p.containerConnectionString;
      schema = p.schema;
      role = p.role;
    } catch (err) {
      if (!containerUrl) throw err;
      app.log.warn({ slug, err }, "database ensure failed — continuing with stored credentials");
    }

    let connectionString = containerUrl;
    if (req.callerApp.kind !== "managed") {
      const admin = new URL(config.TWODB_PG_ADMIN_URL);
      const u = new URL(containerUrl);
      u.hostname = admin.hostname;
      u.port = admin.port || "5432";
      connectionString = u.toString();
    }

    let dataKey: string | undefined = undefined;
    const fresh = await registry.getApp(slug);
    if (fresh?.data_key_encrypted) {
      try {
        dataKey = decryptSecret(fresh.data_key_encrypted, config.AUTH_SECRET);
      } catch {
        app.log.warn({ slug }, "stored data key failed to decrypt — omitting");
      }
    } else {
      dataKey = randomBytes(32).toString("hex");
      await registry.setDataKey(slug, encryptSecret(dataKey, config.AUTH_SECRET));
    }

    const s3 =
      config.TWODB_S3_BUCKET && config.TWODB_S3_ACCESS_KEY_ID && config.TWODB_S3_SECRET_ACCESS_KEY
        ? {
            bucket: config.TWODB_S3_BUCKET,
            prefix: `${slug}/`,
            region: config.TWODB_S3_REGION ?? null,
            endpoint: config.TWODB_S3_ENDPOINT ?? null,
            forcePathStyle: config.TWODB_S3_FORCE_PATH_STYLE ?? Boolean(config.TWODB_S3_ENDPOINT),
            accessKeyId: config.TWODB_S3_ACCESS_KEY_ID,
            secretAccessKey: config.TWODB_S3_SECRET_ACCESS_KEY,
          }
        : null;

    return {
      slug,
      postgres: { connectionString, schema, role },
      s3,
      ...(dataKey ? { dataKey } : {}),
    };
  });

  // --- App tokens (session-only admin API) -------------------------------
  app.get("/registry/apps/:slug/tokens", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    return { tokens: await registry.listTokens(slug) };
  });

  /** Mints a token (expiry TWODB_APP_TOKEN_TTL_DAYS, default 30d) for an app TwoDB doesn't run. Plaintext is returned once. */
  app.post("/registry/apps/:slug/tokens", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!SLUG_RE.test(slug) || slug === "twodb") return reply.code(400).send({ error: "invalid slug" });
    const t = await issueApiToken(slug, { registry, config });
    return { token: t.appToken, expiresAt: t.expiresAt };
  });

  /** Rotate an app's token from the UI (session only). Unmanaged: new token returned once. Managed: container is recreated async. */
  app.post("/registry/apps/:slug/rotate-token", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (slug === "twodb") return reply.code(400).send({ error: "the control plane has no app token" });
    try {
      const r = await rotateAppToken(slug, { registry, config });
      if (r.managed) {
        runLifecycle(slug, r.run);
        return { ok: true, managed: true, status: "installing" };
      }
      return { ok: true, managed: false, token: r.appToken, expiresAt: r.expiresAt };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.delete("/registry/tokens/:id", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    await registry.revokeTokenById((req.params as { id: string }).id);
    return { ok: true };
  });

  // Liveness sweep: apps ping every 10s; silence for >30s => inactive.
  const sweeper = setInterval(() => {
    registry.markStale(new Date(Date.now() - config.TWODB_HEARTBEAT_TIMEOUT_MS).toISOString()).catch((err) => app.log.warn({ err }, "heartbeat sweep failed"));
  }, 10_000);
  sweeper.unref();
  app.addHook("onClose", async () => clearInterval(sweeper));

  app.get("/registry/apps", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const apps = await registry.listApps();
    return apps.map((a) => ({
      slug: a.slug,
      // Display name: the catalog's brand name when known (rows seeded before names were stored
      // hold the lowercase slug), else what the app reported.
      name: getCatalogEntry(a.slug)?.name ?? a.name,
      basePath: a.base_path,
      status: a.status,
      installStatus: a.install_status,
      version: a.version,
      managed: a.managed === 1,
      httpUrl: a.http_url,
      capabilities: JSON.parse(a.capabilities || "[]"),
    }));
  });

  // --- S3 explorer (the install's shared bucket; every app's blobs live
  // under its `<slug>/` prefix). Session-only, like the other admin APIs.
  // Root keys can never collide with an app prefix (slugs match
  // /^[a-z0-9][a-z0-9-]*$/), so "/" is a valid place for install-level files.
  const s3Configured = Boolean(config.TWODB_S3_BUCKET && config.TWODB_S3_ACCESS_KEY_ID && config.TWODB_S3_SECRET_ACCESS_KEY);
  const s3Client = async () => {
    const { S3Client } = await import("@aws-sdk/client-s3");
    return new S3Client({
      region: config.TWODB_S3_REGION ?? "us-east-1",
      endpoint: config.TWODB_S3_ENDPOINT,
      forcePathStyle: config.TWODB_S3_FORCE_PATH_STYLE ?? Boolean(config.TWODB_S3_ENDPOINT),
      credentials: { accessKeyId: config.TWODB_S3_ACCESS_KEY_ID!, secretAccessKey: config.TWODB_S3_SECRET_ACCESS_KEY! },
    });
  };
  const EXPLORER_MAX_UPLOAD = 256 * 1024 * 1024;
  /** Guards against the key tricks S3 happily accepts but explorers shouldn't: absolute paths, dot segments, NUL. */
  const cleanS3Key = (raw: string): string | null => {
    const key = raw.trim().replace(/^\/+|\/+$/g, "");
    if (!key || key.includes("\0")) return null;
    if (key.split("/").some((seg) => seg === "." || seg === "..")) return null;
    return key;
  };

  app.get("/registry/s3", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    return {
      configured: s3Configured,
      bucket: config.TWODB_S3_BUCKET ?? null,
      endpoint: config.TWODB_S3_ENDPOINT ?? null,
      region: config.TWODB_S3_REGION ?? null,
    };
  });

  app.get("/registry/s3/objects", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    if (!s3Configured) return reply.code(503).send({ error: "S3 is not configured (TWODB_S3_* unset)" });
    const q = req.query as { prefix?: string };
    const raw = (q.prefix ?? "").trim().replace(/^\/+/, "");
    if (raw.includes("\0") || raw.split("/").some((s) => s === "." || s === "..")) return reply.code(400).send({ error: "invalid prefix" });
    const prefix = raw && !raw.endsWith("/") ? `${raw}/` : raw;
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const out = await (await s3Client()).send(new ListObjectsV2Command({ Bucket: config.TWODB_S3_BUCKET, Prefix: prefix, Delimiter: "/", MaxKeys: 1000 }));
    return {
      bucket: config.TWODB_S3_BUCKET,
      prefix,
      folders: (out.CommonPrefixes ?? []).map((p) => p.Prefix!.slice(prefix.length).replace(/\/$/, "")),
      objects: (out.Contents ?? [])
        .filter((o) => o.Key !== prefix)
        .map((o) => ({ key: o.Key, name: o.Key!.slice(prefix.length), size: o.Size ?? 0, lastModified: o.LastModified?.toISOString() ?? null })),
      truncated: out.IsTruncated ?? false,
    };
  });

  app.get("/registry/s3/object", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    if (!s3Configured) return reply.code(503).send({ error: "S3 is not configured (TWODB_S3_* unset)" });
    const key = cleanS3Key(String((req.query as { key?: string }).key ?? ""));
    if (!key) return reply.code(400).send({ error: "invalid key" });
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    try {
      const out = await (await s3Client()).send(new GetObjectCommand({ Bucket: config.TWODB_S3_BUCKET, Key: key }));
      if (!out.Body) return reply.code(404).send({ error: "not found" });
      reply.header("content-disposition", `attachment; filename="${encodeURIComponent(key.split("/").pop() ?? "blob")}"`);
      reply.type(out.ContentType ?? "application/octet-stream");
      if (out.ContentLength != null) reply.header("content-length", String(out.ContentLength));
      return reply.send(out.Body as NodeJS.ReadableStream);
    } catch (err) {
      if ((err as { name?: string }).name === "NoSuchKey") return reply.code(404).send({ error: "not found" });
      throw err;
    }
  });

  app.put("/registry/s3/object", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    if (!s3Configured) return reply.code(503).send({ error: "S3 is not configured (TWODB_S3_* unset)" });
    const key = cleanS3Key(String((req.query as { key?: string }).key ?? ""));
    if (!key) return reply.code(400).send({ error: "invalid key" });
    const body = req.body as Buffer | undefined;
    if (!body || !body.length) return reply.code(400).send({ error: "body required" });
    if (body.length > EXPLORER_MAX_UPLOAD) return reply.code(413).send({ error: `object too large (max ${EXPLORER_MAX_UPLOAD / 1048576}MB)` });
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await (
      await s3Client()
    ).send(
      new PutObjectCommand({
        Bucket: config.TWODB_S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: (req.headers["content-type"] as string) || "application/octet-stream",
      }),
    );
    return { ok: true, key, size: body.length };
  });

  app.delete("/registry/s3/object", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    if (!s3Configured) return reply.code(503).send({ error: "S3 is not configured (TWODB_S3_* unset)" });
    const key = cleanS3Key(String((req.query as { key?: string }).key ?? ""));
    if (!key) return reply.code(400).send({ error: "invalid key" });
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await (await s3Client()).send(new DeleteObjectCommand({ Bucket: config.TWODB_S3_BUCKET, Key: key }));
    return { ok: true };
  });

  /**
   * Presigned URLs for ANY key in the shared bucket, for granted apps only (TWODB_S3_PRESIGN_GRANTS, default toolkit).
   * Apps normally see just their `<slug>/` prefix; this is the controlled way for a platform app (toolkit) to let a
   * machine without S3 credentials (a runner) read another app's object or write next to it. The caller is trusted to
   * have authorised the key for its workspace (the bucket has no workspace segment) — every mint is audit-logged.
   */
  app.post("/registry/s3/presign", async (req, reply) => {
    const caller = req.callerApp.slug;
    if (!req.callerApp.verified || !caller) return reply.code(401).send({ error: "invalid app token" });
    if (!config.TWODB_S3_PRESIGN_GRANTS.includes(caller)) return reply.code(403).send({ error: `app "${caller}" may not presign bucket keys` });
    if (!s3Configured) return reply.code(503).send({ error: "S3 is not configured (TWODB_S3_* unset)" });
    const b = (req.body ?? {}) as { ops?: Array<{ method?: string; key?: string; expiresIn?: number; contentType?: string }> };
    const ops = Array.isArray(b.ops) ? b.ops : [];
    if (ops.length === 0 || ops.length > 500) return reply.code(400).send({ error: "ops must hold 1-500 entries" });
    const { S3Client, GetObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3");
    const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
    const endpoint = config.TWODB_S3_PUBLIC_ENDPOINT ?? config.TWODB_S3_ENDPOINT;
    // Signing is local (no network); the client only needs the host runners will call.
    const client = new S3Client({
      region: config.TWODB_S3_REGION ?? "us-east-1",
      endpoint,
      forcePathStyle: config.TWODB_S3_FORCE_PATH_STYLE ?? Boolean(endpoint),
      credentials: { accessKeyId: config.TWODB_S3_ACCESS_KEY_ID!, secretAccessKey: config.TWODB_S3_SECRET_ACCESS_KEY! },
    });
    const urls: Array<{ method: string; key: string; url: string; expiresAt: string }> = [];
    for (const op of ops) {
      const method = String(op.method ?? "").toUpperCase();
      const key = cleanS3Key(String(op.key ?? ""));
      if (!key || (method !== "GET" && method !== "PUT")) return reply.code(400).send({ error: "each op needs method GET|PUT and a valid key" });
      const expiresIn = Math.min(Math.max(Math.floor(Number(op.expiresIn) || 3600), 60), 6 * 3600);
      const cmd =
        method === "GET"
          ? new GetObjectCommand({ Bucket: config.TWODB_S3_BUCKET, Key: key })
          : new PutObjectCommand({ Bucket: config.TWODB_S3_BUCKET, Key: key, ...(op.contentType ? { ContentType: op.contentType } : {}) });
      const url = await getSignedUrl(client, cmd, { expiresIn, ...(method === "PUT" && op.contentType ? { signableHeaders: new Set(["content-type"]) } : {}) });
      urls.push({ method, key, url, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() });
    }
    req.log.info({ caller, ops: urls.map((u) => `${u.method} ${u.key}`) }, "s3 presign");
    reply.header("cache-control", "no-store");
    return { urls };
  });

  /** Register an external (unmanaged) app: URL-based entry for the gateway; lifecycle stays with the app. */
  app.post("/registry/apps/external", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const body = req.body as { slug?: string; name?: string; httpUrl?: string; basePath?: string; capabilities?: string[] };
    if (!body?.slug || !body?.name || !body?.httpUrl) return reply.code(400).send({ error: "slug, name and httpUrl are required" });
    const result = await registry.registerExternal({
      slug: body.slug,
      name: body.name,
      httpUrl: body.httpUrl,
      basePath: body.basePath,
      capabilities: body.capabilities,
    });
    if (!result.ok) return reply.code(409).send({ error: result.reason });
    return { ok: true };
  });

  app.get("/registry/apps/:slug/endpoint.json", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    const row = await registry.getApp(slug);
    if (!row) return reply.code(404).send({ error: "not found" });
    reply.type("application/json");
    if (row.manifest_json) return row.manifest_json;
    // External apps never self-report at boot — fall back to the checked-in
    // endpoint.json from TwoDB's own monorepo checkout (same strategy as
    // messages.json below).
    try {
      const file = path.join(REPO_ROOT, "apps", slug, "endpoint.json");
      return await fs.readFile(file, "utf8");
    } catch {
      return reply.code(404).send({ error: "not found" });
    }
  });

  // --- CLI surface: the twodb CLI fetches { cli, manifest } per app in one call.
  // cli comes from the registration payload when the app declares one, else
  // the checked-in apps/<slug>/cli.json, else null (the CLI falls back to
  // endpoint-derived commands). manifest is the same object endpoint.json serves.
  /** An app's { cli, manifest } as the CLI sees it: registration payload first, else the checked-in files. */
  const loadCliInfo = async (row: NonNullable<Awaited<ReturnType<typeof registry.getApp>>>) => {
    let cli: unknown = null;
    if (row.cli_json) {
      try {
        cli = JSON.parse(row.cli_json);
      } catch {
        cli = null;
      }
    }
    if (!cli) {
      // Fall back to the app's checked-in cli.json in TwoDB's monorepo checkout.
      try {
        cli = JSON.parse(await fs.readFile(path.join(REPO_ROOT, "apps", row.slug, "cli.json"), "utf8"));
      } catch {
        cli = null;
      }
    }
    let manifest: unknown = null;
    if (row.manifest_json) {
      try {
        manifest = JSON.parse(row.manifest_json);
      } catch {
        manifest = null;
      }
    }
    if (!manifest) {
      try {
        manifest = JSON.parse(await fs.readFile(path.join(REPO_ROOT, "apps", row.slug, "endpoint.json"), "utf8"));
      } catch {
        manifest = null;
      }
    }
    return { cli, manifest };
  };

  app.get("/registry/apps/:slug/cli.json", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    const row = await registry.getApp(slug);
    if (!row) return reply.code(404).send({ error: "not found" });
    reply.type("application/json");
    return loadCliInfo(row);
  });

  /**
   * Every active app with its manifest (endpoints + request schemas), for a trusted platform app that exposes the
   * whole API surface as tools (toolkit's "TwoDB tools"). App-token auth, and only for callers holding a `caller>*`
   * act grant — the same trust that lets them act in any app.
   */
  app.get("/registry/catalog", async (req, reply) => {
    const caller = req.callerApp.slug;
    if (!req.callerApp.verified || !caller) return reply.code(401).send({ error: "invalid app token" });
    if (!actGrants.has(`${caller}>*`)) return reply.code(403).send({ error: `app "${caller}" may not read the app catalog` });
    const rows = (await registry.listApps()).filter((a) => a.status === "active");
    const out = [];
    for (const a of rows) {
      const info = await loadCliInfo(a);
      out.push({ slug: a.slug, name: getCatalogEntry(a.slug)?.name ?? a.name, basePath: a.base_path, version: a.version, manifest: info.manifest });
    }
    reply.header("cache-control", "no-store");
    return out;
  });

  // Messages contract (jobs + broadcast events) isn't part of the
  // self-reported manifest — apps generate their own messages.json from
  // messages.ts, so TwoDB serves the checked-in copy from its own monorepo
  // checkout rather than asking the app for it.
  app.get("/registry/apps/:slug/messages.json", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    try {
      const file = path.join(REPO_ROOT, "apps", slug, "messages.json");
      const content = await fs.readFile(file, "utf8");
      return reply.type("application/json").send(content);
    } catch {
      return reply.code(404).send({ error: `no messages contract for "${slug}"` });
    }
  });

  // --- Orchestrator: install/lifecycle-manage apps via Docker -------------
  app.get("/orchestrator/catalog", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    return APP_CATALOG.map((e) => ({ slug: e.slug, hostPort: e.hostPort }));
  });

  // --- API keys (workspace platform's api_key table — what x-api-key auth
  // verifies against). Session-only: creating keys is an interactive act. ---
  app.get("/registry/api-keys", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    return { keys: await workspacePlatform.listApiKeys(ctx.workspaceId) };
  });

  // --- Spaces: the workspace's sub-scopes that apps (e.g. TwoRoute
  // connections) link themselves to. Session-only, workspace-scoped. ---
  app.get("/registry/spaces", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const spaces = await workspacePlatform.listSpaces(ctx.workspaceId);
    return { spaces: spaces.map((s) => ({ id: s.id, name: s.name, createdAt: (s as any).created_at ?? null })) };
  });

  // --- Members: users of the caller's workspace (id + display fields), so apps can
  // render assignee pickers/avatars without owning user data. Session-only. ---
  app.get("/registry/members", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const rows = await (db as any)
      .selectFrom("workspace_member")
      .innerJoin("user", "user.id", "workspace_member.user_id")
      .select(["user.id as id", "user.name as name", "user.email as email", "user.image as image", "workspace_member.role as role"])
      .where("workspace_member.workspace_id", "=", ctx.workspaceId)
      .orderBy("user.name")
      .execute();
    return { members: rows, me: ctx.userId };
  });

  app.post("/registry/spaces", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const body = req.body as { name?: string };
    const name = body?.name?.trim();
    if (!name) return reply.code(400).send({ error: "name is required" });
    // Same workspace as the caller's — spaces can't be created cross-workspace.
    const space = await workspacePlatform.createSpace(ctx.workspaceId, name);
    return { space: { id: space.id, name: space.name } };
  });

  app.post("/registry/api-keys", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const body = req.body as { name?: string };
    const name = body?.name?.trim();
    if (!name) return reply.code(400).send({ error: "name is required" });
    // Raw key returned exactly once — only its sha256 is stored.
    const issued = await workspacePlatform.issueApiKey(ctx.workspaceId, ctx.userId!, name);
    return {
      key: {
        id: issued.id,
        name: issued.name,
        prefix: issued.prefix,
        scopes: JSON.parse(issued.scopes) as string[],
        createdAt: issued.created_at,
        lastUsedAt: null,
        revokedAt: null,
      },
      rawKey: issued.rawKey,
    };
  });

  app.delete("/registry/api-keys/:id", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx || ctx.kind !== "session") return reply.code(401).send({ error: "unauthorized" });
    const { id } = req.params as { id: string };
    // Only revoke keys that belong to the caller's workspace — never by bare id.
    const keys = await workspacePlatform.listApiKeys(ctx.workspaceId);
    if (!keys.some((k) => k.id === id)) return reply.code(404).send({ error: "not found" });
    await workspacePlatform.revokeApiKey(id);
    return { ok: true };
  });

  /**
   * Runs a long-lived lifecycle operation (docker build + run can take
   * minutes on first install) in the background so the HTTP call returns
   * immediately. Failures are recorded as install_status "failed" and
   * logged — clients poll `GET /orchestrator/apps/:slug/status`.
   */
  function runLifecycle(slug: string, op: () => Promise<void>) {
    void op().catch(async (err) => {
      app.log.error({ err, slug }, "lifecycle operation failed");
      await registry.setInstallStatus(slug, "failed").catch(() => {});
    });
  }

  /** 409s for external apps: their lifecycle belongs to whoever runs them, not us. */
  async function requireManaged(slug: string, reply: unknown): Promise<boolean> {
    const row = await registry.getApp(slug);
    if (row && row.managed === 0) {
      (reply as any).code(409).send({ error: `"${slug}" is an external (unmanaged) app — its lifecycle is owned outside the control plane` });
      return false;
    }
    return true;
  }

  app.post("/orchestrator/apps/:slug/install", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!(await requireManaged(slug, reply))) return;
    const version = (req.body as { version?: string } | null)?.version;
    try {
      runLifecycle(slug, () => installApp(slug, { registry, config }, version));
      return { ok: true, status: "installing" };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  // --- Dev-mode primitives: same token/DB provisioning as a full install,
  // without touching Docker — for running an app directly via `pnpm dev`
  // instead of as a container. See apps/<slug>/README.md "Local dev" for
  // the exact steps.
  app.post("/orchestrator/apps/:slug/issue-token", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    try {
      const { appToken, expiresAt } = await issueApiToken(slug, { registry, config });
      return { appToken, expiresAt };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.post("/orchestrator/apps/:slug/provision-db", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    try {
      const rotate = Boolean((req.body as { rotate?: boolean } | null)?.rotate);
      const result = await provisionDatabase(slug, { registry, config }, { rotate });
      return result;
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.post("/orchestrator/apps/:slug/start", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!(await requireManaged(slug, reply))) return;
    await startApp(slug, { registry, config });
    return { ok: true };
  });

  app.post("/orchestrator/apps/:slug/stop", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!(await requireManaged(slug, reply))) return;
    await stopApp(slug, { registry, config });
    return { ok: true };
  });

  app.post("/orchestrator/apps/:slug/restart", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!(await requireManaged(slug, reply))) return;
    await restartApp(slug, { registry, config });
    return { ok: true };
  });

  app.post("/orchestrator/apps/:slug/upgrade", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    if (!(await requireManaged(slug, reply))) return;
    const version = (req.body as { version?: string } | null)?.version;
    try {
      runLifecycle(slug, () => upgradeApp(slug, { registry, config }, version));
      return { ok: true, status: "installing" };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.delete("/orchestrator/apps/:slug", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    const row = await registry.getApp(slug);
    if (row?.managed === 0) {
      await registry.remove(slug);
      return { ok: true };
    }
    await removeApp(slug, { registry, config });
    return { ok: true };
  });

  app.get("/orchestrator/apps/:slug/status", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { slug } = req.params as { slug: string };
    const row = await registry.getApp(slug);
    const containerStatus = await getContainerStatus(slug, { registry, config });
    return {
      slug,
      installStatus: row?.install_status ?? "not_installed",
      registrationStatus: row?.status ?? "unknown",
      containerStatus,
      version: row?.version ?? null,
      imageTag: row?.image_tag ?? null,
      lastSeenAt: row?.last_seen_at ?? null,
    };
  });

  // --- Federated search (v1: manifest-declared capability fan-out) -------
  app.post("/search", async (req, reply) => {
    const ctx = await resolveContext(new Headers(req.headers as any));
    if (!ctx) return reply.code(401).send({ error: "unauthorized" });
    const { query } = req.body as { query: string };
    const results = await federatedSearch(registry, ctx, query);
    return { results };
  });

  // --- Generic app proxy: everything else goes through here ---------------
  app.all("/apps/:slug/*", async (req, reply) => {
    const { slug } = req.params as { slug: string; "*": string };
    const app_ = await registry.getApp(slug);
    // Registered row is enough to proxy: external apps never self-report a
    // manifest at boot, so an empty manifest_json must not block their traffic.
    if (!app_) {
      return reply.code(404).send({ error: `app "${slug}" is not registered` });
    }

    const ctx = await resolveContext(
      new Headers(req.headers as any),
      (req.headers["x-twodb-workspace-id"] as string) ?? null,
      (req.headers["x-twodb-space-ids"] as string) ?? null,
    );
    const subPath = req.url.replace(new RegExp(`^/apps/${slug}`), "") || "/";
    // Anonymous read-only exception: GET /apps/<slug>/api/public/* (share links etc.) is proxied
    // WITHOUT identity — the app declares such endpoints auth:"public" and validates its own token.
    if (!ctx) {
      // App-to-app: a service token may reach only the target app's `/_svc/*` surface. The gateway
      // checks signature + audience here; the receiving app verifies again (scope, workspace) itself.
      const bearer = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
      if (bearer && looksLikeServiceToken(bearer)) {
        try {
          const claims = verifyServiceToken(bearer, { keys: [serviceKey.jwk], audience: slug });
          if (/^\/_svc\//.test(subPath)) return proxyToApp(req, reply, app_, subPath, null);
          // Act-as-workspace: only for granted pairs, and only the workspace the control plane signed into the token.
          if (claims.scp.includes(ACT_SCOPE) && actAllowed(claims.sub, slug)) {
            // The granted caller names the space the call is for (e.g. toolkit relaying an agent's tool call); the
            // workspace stays the one we signed into the token.
            const spaceIds = String(req.headers["x-twodb-space-ids"] ?? "")
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean);
            return proxyToApp(req, reply, app_, subPath, { kind: "service", userId: null, workspaceId: claims.wid, spaceIds, serviceApp: claims.sub });
          }
          return reply.code(403).send({ error: "service token is not allowed to call this route" });
        } catch (err) {
          if (err instanceof ServiceTokenError) return reply.code(401).send({ error: err.message });
          throw err;
        }
      }
      // Anonymous surface: the app's bundled SPA (everything outside /api and /_svc — HTML, JS, CSS,
      // images; the SPA itself signs the user in) and explicitly public API routes (/api/public/<token>, share links
      // and authenticated automation webhooks). Public POST is limited to that prefix; the app owns token/secret checks.
      const readOnly = req.method === "GET" || req.method === "HEAD";
      const publicApi = /^\/api\/public\/[A-Za-z0-9_-]+(\?.*)?$/.test(subPath);
      if ((readOnly || req.method === "POST") && publicApi) return proxyToApp(req, reply, app_, subPath, null);
      if (readOnly && !/^\/(api|_svc)(\/|\?|$)/.test(subPath)) return proxyToApp(req, reply, app_, subPath, null);
      return reply.code(401).send({ error: "unauthorized" });
    }
    await proxyToApp(req, reply, app_, subPath, ctx);
  });

  app.get("/healthz", async () => ({ ok: true }));

  // --- WebSocket passthrough (see ws-passthrough.ts) ---------------------
  // Attached to the raw http.Server so upgrade requests never hit the
  // Fastify router. __resolveContext is consumed by the passthrough for
  // caller-side upgrades (it re-resolves identity from raw headers).
  const serverAny = app as unknown as {
    __resolveContext: (h: Headers, a?: string | null, b?: string | null) => Promise<unknown>;
  };
  serverAny.__resolveContext = resolveContext as unknown as typeof serverAny.__resolveContext;
  registerWsPassthrough(
    app,
    (slug) => registry.getApp(slug),
    (slug, token) => registry.verifyToken(slug, token),
    routeHost,
    config.TWODB_CONSOLE_URL,
  );

  // --- Storybook (hidden): the shared Blocks design-system Storybook, built into the image at
  // blocks/storybook-static. Served at /storybook/ on the console host; deliberately not linked from any UI.
  const storybookDir = process.env.TWODB_STORYBOOK_DIR ?? path.join(REPO_ROOT, "blocks/storybook-static");
  if (existsSync(path.join(storybookDir, "index.html"))) {
    await app.register(fastifyStatic, { root: storybookDir, prefix: "/storybook/", index: ["index.html"], decorateReply: false });
    app.get("/storybook", async (_req, reply) => reply.redirect("/storybook/"));
  }

  // --- Admin webapp: serve the built SPA when its dist exists (production
  // image builds it; dev uses the Vite dev server on :6500 instead).
  const webappDist = path.join(REPO_ROOT, "apps/twodb/webapp/dist");
  if (existsSync(path.join(webappDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webappDist, wildcard: false, index: false });
    app.setNotFoundHandler((req, reply) => {
      const pathname = new URL(req.url, "http://internal").pathname;
      const isApi = /^\/(api|registry|orchestrator|apps|search|healthz|storybook)(\/|$)/.test(pathname);
      const wantsHtml = !isApi && ((req.headers.accept ?? "").includes("text/html") || (req.method === "GET" && !path.extname(pathname)));
      if (req.method === "GET" && wantsHtml) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not found" });
    });
  }

  return app;
}
