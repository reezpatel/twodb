import Fastify from "fastify";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Effect } from "effect";
import { createConsoleAuth, requireUser } from "../identity/auth.js";
import { createWorkspace, listUserWorkspaces } from "../identity/workspaces.js";
import { ObjectStorage, objectStorageLayer } from "../storage/object-storage.js";
import { RuntimeRegistry } from "./registry.js";
import { PluginProcesses } from "./processes.js";
import { InvocationSigner } from "../security/invocation.js";
import { randomId } from "../crypto.js";
import type { ConsoleConfig } from "../config.js";
import type { ConsoleDatabase } from "../db/schema.js";
import { connectPluginWebsocket, resolvePluginWebsocket } from "./websocket.js";
import { Keyring } from "../keyring/keyring.js";
import { ApiKeyService } from "../gateway/api-keys.js";
import { registerApiKeyWorkspace } from "../gateway/api-key-workspace.js";
import { registerPluginGateway } from "../gateway/http.js";
import { registerBrowserHttp } from "../gateway/browser-http.js";
import { registerStorageBrowser } from "../gateway/storage-browser.js";
import { createSpace, deleteSpace, listSpaces, renameSpace } from "../identity/spaces.js";
import { registerExtensionAuth } from "../identity/extension-auth-routes.js";
import { registerPublicHost } from "../gateway/public-http.js";
import { PublicHostTakenError, publicHostHolder } from "../gateway/public-host.js";
import { listPackageUpgrades, upgradePackages } from "../installer/upgrades.js";
import { RecordingStorageService } from "../storage/recording-storage.js";
import { registerRecordingStorageGateway } from "../storage/recording-gateway.js";
import { registerShellPreferences } from "../preferences/routes.js";
import type { PluginManifest } from "@twodb/plugin-protocol";

/** HTTP status for a typed plugin failure. Explicit codes win; otherwise a non-retryable plugin error is a client error. */
const STATUS_404 = new Set([
  "not_found",
  "record_not_found",
  "database_not_found",
  "asset_not_found",
  "view_not_found",
  "field_not_found",
  "method_not_found",
  "no_connection",
  // fincal: one code per ledger table
  "account_not_found",
  // calendar events
  "event_not_found",
  "calendar_not_found",
  "category_not_found",
  "txn_not_found",
  "budget_not_found",
  "envelope_not_found",
  "envelope_alloc_not_found",
  "goal_not_found",
  "goal_contribution_not_found",
  "holding_not_found",
  "liability_not_found",
  // layer (boards): boards, groups, assets, events
  "board_not_found",
  "group_not_found",
  "asset_not_found",
  "event_not_found",
  "icon_not_found",
  "item_not_found",
  "folder_not_found",
  "message_not_found",
  "contact_not_found",
]);
const STATUS_409_EXTRA = ["in_use", "conflict", "no_default_storage", "version_conflict", "folder_name_conflict", "contact_email_conflict"];
const STATUS_400 = new Set([
  "invalid_input",
  "unsupported_media_type",
  "too_large",
  "invalid_topic",
  "payload_too_large",
  "invalid_json",
  "file_too_large",
  "backend_unreachable",
]);
const STATUS_403 = new Set(["workspace_forbidden", "space_forbidden", "permission_denied", "capability_denied", "plugin_not_allowed", "superadmin_required"]);
const STATUS_409 = new Set(["name_taken", "view_mismatch", ...STATUS_409_EXTRA]);
const STATUS_504 = new Set(["deadline_exceeded", "upstream_timeout"]);
function hostHttpStatus(code: string, retryable: boolean): number {
  if (STATUS_404.has(code)) return 404;
  if (STATUS_400.has(code)) return 400;
  if (STATUS_403.has(code)) return 403;
  if (STATUS_409.has(code)) return 409;
  if (STATUS_504.has(code)) return 504;
  if (code === "plugin_unavailable") return 503;
  // Plugin-domain rejections (validation, state checks) are non-retryable: the caller must change the request.
  if (code && !retryable) return 400;
  return code ? 502 : 503;
}

export async function buildConsoleServer(config: ConsoleConfig, db: ConsoleDatabase) {
  const app = Fastify({ logger: true, bodyLimit: 16 * 1024 * 1024 });
  const auth = createConsoleAuth(db, config);
  const signer = new InvocationSigner(db, config.authSecret);
  const storageLayer = objectStorageLayer(config);
  const storage = Effect.runSync(Effect.provide(ObjectStorage, storageLayer));
  // Keys are wrapped by TWODB_KEYRING_SECRET (falls back to AUTH_SECRET) so the secure store can be re-keyed independently.
  const keyring = new Keyring(db, process.env.TWODB_KEYRING_SECRET || config.authSecret);
  await keyring.init();
  const apiKeys = new ApiKeyService(db);
  const recordingStorage = new RecordingStorageService(db, config, config.authSecret);
  const registry = new RuntimeRegistry(
    config.plugins.invocationTimeoutMs,
    db,
    storage,
    signer,
    path.join(config.consoleDir, "runtime-secrets"),
    keyring,
    recordingStorage,
  );
  const processes = new PluginProcesses(db, registry, signer, config);
  let localWatcher: import("../installer/watch-local.js").LocalPluginWatcher | undefined;
  if (config.pluginWatch.enabled) {
    const { LocalPluginWatcher } = await import("../installer/watch-local.js");
    localWatcher = new LocalPluginWatcher(db, processes, config.pluginWatch);
  }

  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  // Fastify does not route HTTP upgrades. Declared plugin sockets are proxied to
  // the active worker's private Unix socket; all other upgrades are rejected.
  app.server.on("upgrade", async (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "/", config.consoleUrl);
      const target = await resolvePluginWebsocket(url.pathname, processes);
      if (!target) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      let invocation: string | undefined;
      if (!target.public) {
        const identity = await requireUser(auth, db, new Headers(req.headers as Record<string, string>));
        if (!identity) {
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const workspaceId = url.searchParams.get("workspaceId") ?? "";
        if (!identity.memberships.some((membership) => membership.workspace_id === workspaceId)) {
          socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const spaceIds = (url.searchParams.get("spaceIds") ?? "").split(",").filter(Boolean);
        const { requestContext, validateMembership } = await import("../security/invocation.js");
        const issued = signer.issue(requestContext({ userId: identity.user.id, workspaceId, spaceIds, targetPluginId: target.pluginId }));
        await validateMembership(db, issued);
        invocation = JSON.stringify(issued);
      }
      connectPluginWebsocket({ req, socket, head, target, invocation });
    } catch {
      if (!socket.destroyed) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
      }
    }
  });

  app.all("/api/auth/*", async (req, reply) => {
    const url = new URL(req.url, config.consoleUrl);
    const headers = new Headers(req.headers as any);
    const rawBody = req.body === undefined ? new Uint8Array() : Buffer.isBuffer(req.body) || typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    const body = ["GET", "HEAD"].includes(req.method)
      ? undefined
      : new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(Buffer.from(rawBody)));
            controller.close();
          },
        });
    const response = await auth.handler(new Request(url, { method: req.method, headers, body, duplex: "half" } as any));
    reply.code(response.status);
    response.headers.forEach((v, k) => reply.header(k, v));
    return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  });

  const user = async (req: any, reply: any) => {
    const identity = await requireUser(auth, db, new Headers(req.headers));
    if (!identity) {
      await reply.code(401).send({ error: "unauthorized" });
      return null;
    }
    return identity;
  };
  const superadmin = async (req: any, reply: any) => {
    const identity = await user(req, reply);
    if (!identity) return null;
    if (!identity.user.is_superadmin) {
      await reply.code(403).send({ error: "superadmin_required" });
      return null;
    }
    return identity;
  };

  app.get("/healthz", async () => ({ ok: true, service: "twodb-console", protocol: "v1", siteUrl: config.siteUrl, sitesDomain: config.sitesDomain ?? null }));

  // Every host that is not SITE_URL belongs to the installed plugin holding the catch-all claim. Registered before any
  // route so a published site owns `/`, `/api/...` and every other path on its own host.
  registerPublicHost(app, { db, processes, siteUrl: config.siteUrl });
  if (config.domain === "localhost" && process.env.TWODB_DEV_AUTH === "true") {
    app.post("/api/dev/bootstrap", async (req, reply) => {
      const address = req.socket.remoteAddress ?? "";
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address)) return reply.code(403).send({ error: "loopback_required" });
      const { seedLocalIdentity } = await import("../identity/seed.js");
      const identity = await seedLocalIdentity(db);
      const space = await db.selectFrom("space").selectAll().where("workspace_id", "=", identity.workspaceId).executeTakeFirstOrThrow();
      const context = await auth.$context;
      const session = await context.internalAdapter.createSession(identity.userId, false, {
        expiresAt: new Date(Date.now() + 3600_000),
        userAgent: "twodb-local-test",
        ipAddress: "127.0.0.1",
      });
      reply.header("cache-control", "no-store");
      return reply.send({ userId: identity.userId, workspaceId: identity.workspaceId, spaceId: space.id, accessToken: session.token });
    });
  }

  app.get("/api/session", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    return {
      user: { id: identity.user.id, name: identity.user.name, isSuperadmin: Boolean(identity.user.is_superadmin) },
      workspaces: await listUserWorkspaces(db, identity.user.id),
    };
  });
  app.post("/api/workspaces", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const body = (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as { name?: unknown };
    const result = await createWorkspace(db, identity.user.id, body.name);
    return reply.code(result.status).send(result.body);
  });
  const jsonBody = (req: any) => (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as any;
  const pluginAdmin = async (req: any, reply: any) => {
    const identity = await user(req, reply);
    if (!identity) return null;
    if (identity.user.is_superadmin || identity.memberships.some((item: any) => ["owner", "admin"].includes(item.role))) return identity;
    await reply.code(403).send({ error: "plugin_admin_required" });
    return null;
  };
  const workspaceAdmin = async (req: any, reply: any, workspaceId: string | undefined) => {
    const identity = await user(req, reply);
    if (!identity) return null;
    if (identity.user.is_superadmin) return identity;
    const membership = identity.memberships.find((item) => item.workspace_id === workspaceId);
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      await reply.code(403).send({ error: "workspace_admin_required" });
      return null;
    }
    return identity;
  };
  const audit = (userId: string, action: string, metadata: unknown) =>
    db
      .insertInto("audit_event")
      .values({ id: randomId(), actor_user_id: userId, plugin_id: null, action, metadata_json: JSON.stringify(metadata), created_at: new Date().toISOString() })
      .execute();

  // --- Spaces: the workspace's sub-scopes. Every member may list/create; rename/delete need owner or admin.
  // The Space created with the workspace is protected. Deleting leaves referencing rows (API keys) as they
  // are — a key scoped to a deleted Space simply has one fewer Space in its scope. ----------------------------
  app.get("/api/spaces", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const workspaceId = String((req.query as any).workspaceId ?? "");
    if (!identity.memberships.some((m) => m.workspace_id === workspaceId)) return reply.code(403).send({ error: "workspace_forbidden" });
    return { spaces: await listSpaces(db, workspaceId) };
  });
  app.post("/api/spaces", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const body = jsonBody(req);
    if (!identity.memberships.some((m) => m.workspace_id === body.workspaceId)) return reply.code(403).send({ error: "workspace_forbidden" });
    const result = await createSpace(db, String(body.workspaceId), body.name);
    if (result.status === 201)
      await audit(identity.user.id, "space.created", { workspaceId: body.workspaceId, spaceId: result.body.space.id, name: result.body.space.name });
    return reply.code(result.status).send(result.body);
  });
  app.patch("/api/spaces/:id", async (req, reply) => {
    const body = jsonBody(req);
    const identity = await workspaceAdmin(req, reply, body.workspaceId);
    if (!identity) return;
    const result = await renameSpace(db, String(body.workspaceId), (req.params as any).id, body.name);
    if (result.status === 200)
      await audit(identity.user.id, "space.renamed", { workspaceId: body.workspaceId, spaceId: result.body.space.id, name: result.body.space.name });
    return reply.code(result.status).send(result.body);
  });
  // --- Members: users of a workspace (id + display fields), so plugins can render assignee pickers/avatars
  // without owning user data. Mirrors the legacy gateway `/registry/members`; session-only. --------------------
  app.get("/api/members", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const workspaceId = String((req.query as any).workspaceId ?? "");
    if (!identity.memberships.some((m) => m.workspace_id === workspaceId)) return reply.code(403).send({ error: "workspace_forbidden" });
    const rows = await (db as any)
      .selectFrom("workspace_member")
      .innerJoin("user", "user.id", "workspace_member.user_id")
      .select(["user.id as id", "user.name as name", "user.email as email", "user.image as image", "workspace_member.role as role"])
      .where("workspace_member.workspace_id", "=", workspaceId)
      .orderBy("user.name")
      .execute();
    return { members: rows, me: identity.user.id };
  });
  app.delete("/api/spaces/:id", async (req, reply) => {
    // DELETE bodies are awkward for many clients; accept the workspace in the query string too.
    const workspaceId = String(jsonBody(req).workspaceId ?? (req.query as any).workspaceId ?? "");
    const identity = await workspaceAdmin(req, reply, workspaceId);
    if (!identity) return;
    const spaceId = (req.params as any).id as string;
    const result = await deleteSpace(db, workspaceId, spaceId);
    if (result.status === 200) await audit(identity.user.id, "space.deleted", { workspaceId, spaceId });
    return reply.code(result.status).send(result.body);
  });

  // --- Workspace API keys (Settings → API keys). Secrets are returned once, on creation. -------------------------------
  app.get("/api/workspaces/:workspaceId/api-keys", async (req, reply) => {
    const workspaceId = (req.params as any).workspaceId as string;
    if (!(await workspaceAdmin(req, reply, workspaceId))) return;
    return { keys: await apiKeys.list(workspaceId) };
  });
  app.post("/api/workspaces/:workspaceId/api-keys", async (req, reply) => {
    const workspaceId = (req.params as any).workspaceId as string;
    const identity = await workspaceAdmin(req, reply, workspaceId);
    if (!identity) return;
    const body = jsonBody(req);
    try {
      const created = await apiKeys.create({
        workspaceId,
        name: String(body.name ?? ""),
        createdBy: identity.user.id,
        spaceIds: Array.isArray(body.spaceIds) ? body.spaceIds.map(String) : [],
        pluginIds: Array.isArray(body.pluginIds) ? body.pluginIds.map(String) : [],
        expiresInDays: Number.isInteger(body.expiresInDays) && body.expiresInDays > 0 && body.expiresInDays <= 3650 ? body.expiresInDays : undefined,
      });
      await db
        .insertInto("audit_event")
        .values({
          id: randomId(),
          actor_user_id: identity.user.id,
          plugin_id: null,
          action: "api_key.created",
          metadata_json: JSON.stringify({ workspaceId, id: created.record.id }),
          created_at: new Date().toISOString(),
        })
        .execute();
      reply.header("cache-control", "no-store");
      return created;
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : "invalid_api_key" });
    }
  });
  app.delete("/api/workspaces/:workspaceId/api-keys/:id", async (req, reply) => {
    const { workspaceId, id } = req.params as any;
    const identity = await workspaceAdmin(req, reply, workspaceId);
    if (!identity) return;
    if (!(await apiKeys.revoke(workspaceId, id))) return reply.code(404).send({ error: "not_found" });
    await audit(identity.user.id, "api_key.revoked", { workspaceId, id });
    return { ok: true };
  });

  await registerApiKeyWorkspace(app, { db, apiKeys });
  await registerExtensionAuth(app, { db, apiKeys, user, workspaceAdmin });
  await registerExtensionAuth(app, { db, apiKeys, user, workspaceAdmin }, "/api/public-client");

  // --- Secure store key management (superadmin) ----------------------------------------------------------------------
  app.get("/api/admin/keyring", async (req, reply) => {
    if (!(await superadmin(req, reply))) return;
    const keys = await db.selectFrom("keyring_key").select(["version", "status", "created_at", "retired_at"]).orderBy("version", "desc").execute();
    const stale = await db
      .selectFrom("plugin_secret")
      .select((eb) => eb.fn.countAll().as("count"))
      .where("key_version", "!=", keyring.currentVersion)
      .executeTakeFirst();
    return { currentVersion: keyring.currentVersion, keys, secretsOnOlderKeys: Number(stale?.count ?? 0) };
  });
  app.post("/api/admin/keyring/rotate", async (req, reply) => {
    const identity = await superadmin(req, reply);
    if (!identity) return;
    const version = await keyring.rotate();
    const migrated = await keyring.rewrapAll();
    await db
      .insertInto("audit_event")
      .values({
        id: randomId(),
        actor_user_id: identity.user.id,
        plugin_id: null,
        action: "keyring.rotated",
        metadata_json: JSON.stringify({ version, migrated }),
        created_at: new Date().toISOString(),
      })
      .execute();
    return { version, migrated };
  });

  app.get("/api/plugins", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const rows = await db
      .selectFrom("installed_plugin")
      .select(["id", "name", "version", "status", "trust", "manifest_json", "artifact_digest"])
      .where("status", "!=", "uninstalled")
      .execute();
    return {
      plugins: rows.map((row) => ({
        id: row.id,
        name: row.name,
        version: row.version,
        status: row.status,
        trust: row.trust,
        ui: JSON.parse(row.manifest_json).ui ?? null,
        assetVersion: row.artifact_digest,
      })),
      /** The plugin serving every host that is not this console's SITE_URL, if one holds the claim. */
      publicHost: await publicHostHolder(db),
    };
  });
  app.get("/api/notifications", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    return {
      notifications: await db.selectFrom("notification").selectAll().where("user_id", "=", identity.user.id).orderBy("created_at", "desc").limit(100).execute(),
    };
  });
  app.post("/api/notifications/:id/read", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    await db
      .updateTable("notification")
      .set({ read_at: new Date().toISOString() })
      .where("id", "=", (req.params as any).id)
      .where("user_id", "=", identity.user.id)
      .execute();
    return { ok: true };
  });
  let upgradeBatch: Promise<Awaited<ReturnType<typeof upgradePackages>>> | null = null;

  app.get("/api/admin/plugins/upgrades", async (req, reply) => {
    if (!(await superadmin(req, reply))) return;
    return listPackageUpgrades(db, config);
  });
  app.post("/api/admin/plugins/upgrades", async (req, reply) => {
    const identity = await superadmin(req, reply);
    if (!identity) return;
    if (upgradeBatch) return reply.code(409).send({ error: "upgrade_in_progress", message: "A package upgrade batch is already running" });
    upgradeBatch = upgradePackages(db, config, (source, trust) => processes.install(source, trust));
    let result: Awaited<typeof upgradeBatch>;
    try {
      result = await upgradeBatch;
    } finally {
      upgradeBatch = null;
    }
    await db
      .insertInto("audit_event")
      .values({
        id: randomId(),
        actor_user_id: identity.user.id,
        plugin_id: null,
        action: "plugin.upgrade_all",
        metadata_json: JSON.stringify(result),
        created_at: new Date().toISOString(),
      })
      .execute();
    return result;
  });
  app.post("/api/admin/plugins/install", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const body = (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as {
      source?: string;
      trust?: "internal" | "external";
    };
    if (!body.source) return reply.code(400).send({ error: "source_required" });
    try {
      return await processes.install(body.source, body.trust);
    } catch (error) {
      // A plugin asking for the public catch-all while another holds it is a conflict, not a broken artifact.
      if (error instanceof PublicHostTakenError) return reply.code(409).send({ error: "public_host_taken", message: error.message, holder: error.holder });
      return reply.code(422).send({ error: error instanceof Error ? error.message : "installation_failed" });
    }
  });
  // Reinstall: re-resolve the plugin from its recorded source and install it as a NEW generation even if the build is
  // identical. Database role/schema, secrets and data are kept (the same install path as an upgrade); a failed
  // reinstall rolls back to the running release.
  app.post("/api/admin/plugins/:id/reinstall", async (req, reply) => {
    try {
      const identity = await pluginAdmin(req, reply);
      if (!identity) return;
      const id = (req.params as any).id as string;
      const row = await db.selectFrom("installed_plugin").select(["source", "trust"]).where("id", "=", id).executeTakeFirst();
      if (!row) return reply.code(404).send({ error: "plugin_not_found" });
      const result = await processes.install(row.source, row.trust, { force: true });
      await db
        .insertInto("audit_event")
        .values({
          id: randomId(),
          actor_user_id: identity.user.id,
          plugin_id: id,
          action: "plugin.reinstalled",
          metadata_json: JSON.stringify({ generation: result.generation, digest: result.digest }),
          created_at: new Date().toISOString(),
        })
        .execute();
      return { ok: true, version: result.plugin.version, generation: result.generation };
    } catch (error) {
      req.log.error({ err: error }, "Plugin reinstall failed");
      const message = error instanceof Error ? error.message : "reinstall_failed";
      if (reply.sent) return;
      return reply.code(422).send({ error: "reinstall_failed", message });
    }
  });
  app.post("/api/admin/plugins/:id/start", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const id = (req.params as any).id;
    if (!(await db.selectFrom("installed_plugin").select("id").where("id", "=", id).executeTakeFirst()))
      return reply.code(404).send({ error: "plugin_not_found" });
    try {
      return await processes.start(id);
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "start_failed" });
    }
  });
  app.post("/api/admin/plugins/:id/stop", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const id = (req.params as any).id;
    if (!(await db.selectFrom("installed_plugin").select("id").where("id", "=", id).executeTakeFirst()))
      return reply.code(404).send({ error: "plugin_not_found" });
    try {
      return await processes.stop(id);
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "stop_failed" });
    }
  });
  app.post("/api/admin/plugins/:id/restart", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const id = (req.params as any).id;
    await processes.stop(id);
    await processes.start(id);
    return { ok: true };
  });
  app.delete("/api/admin/plugins/:id", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const id = (req.params as any).id as string;
    const plugin = await db.selectFrom("installed_plugin").select("status").where("id", "=", id).executeTakeFirst();
    if (!plugin || plugin.status === "uninstalled") return reply.code(404).send({ error: "plugin_not_found" });
    try {
      await processes.remove(id, identity.user.id);
      return { ok: true };
    } catch (error) {
      req.log.error({ err: error }, "Plugin removal failed");
      return reply.code(409).send({ error: "remove_failed", message: error instanceof Error ? error.message : "Unable to remove plugin" });
    }
  });

  app.get("/api/admin/plugins/:id", async (req, reply) => {
    const identity = await pluginAdmin(req, reply);
    if (!identity) return;
    const row = await db
      .selectFrom("installed_plugin")
      .select(["id", "name", "version", "status", "trust", "manifest_json", "artifact_digest"])
      .where("id", "=", (req.params as any).id)
      .where("status", "!=", "uninstalled")
      .executeTakeFirst();
    if (!row) return reply.code(404).send({ error: "plugin_not_found" });
    const manifest = JSON.parse(row.manifest_json);
    return {
      plugin: {
        id: row.id,
        name: row.name,
        version: row.version,
        status: row.status,
        trust: row.trust,
        description: manifest.description ?? "",
        assetVersion: row.artifact_digest,
        ui: manifest.ui ?? null,
        rpc: Array.isArray(manifest.rpc) ? manifest.rpc : [],
        publicHost: manifest.publicHost ?? null,
      },
    };
  });
  app.get("/api/admin/plugins/:id/releases", async (req, reply) => {
    const identity = await superadmin(req, reply);
    if (!identity) return;
    const releases = await db
      .selectFrom("plugin_release")
      .selectAll()
      .where("plugin_id", "=", (req.params as any).id)
      .orderBy("generation", "desc")
      .execute();
    return { releases };
  });
  app.post("/api/admin/plugins/:id/rollback", async (req, reply) => {
    const identity = await superadmin(req, reply);
    if (!identity) return;
    try {
      await processes.rollback((req.params as any).id);
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "rollback_failed" });
    }
  });
  app.post("/api/admin/delegations", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const body = (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as any;
    const membership = identity.memberships.find((item) => item.workspace_id === body.workspaceId);
    if (!membership || !["owner", "admin"].includes(membership.role)) return reply.code(403).send({ error: "workspace_admin_required" });
    if (typeof body.source !== "string" || typeof body.target !== "string" || typeof body.method !== "string" || body.source === body.target)
      return reply.code(400).send({ error: "invalid_delegation" });
    const plugins = await db.selectFrom("installed_plugin").select(["id", "manifest_json"]).where("id", "in", [body.source, body.target]).execute();
    if (plugins.length !== 2) return reply.code(422).send({ error: "unknown_plugin" });
    const source = JSON.parse(plugins.find((plugin) => plugin.id === body.source)!.manifest_json);
    if (
      !source.delegations.some(
        (item: any) =>
          item.target === body.target &&
          (item.capabilities.includes(body.method) || item.capabilities.includes("bridge:*") || item.capabilities.includes(`bridge:${body.method}`)),
      )
    )
      return reply.code(422).send({ error: "delegation_not_declared" });
    const id = crypto.randomUUID();
    await db
      .insertInto("delegated_grant")
      .values({
        id,
        workspace_id: body.workspaceId,
        source_plugin_id: body.source,
        target_plugin_id: body.target,
        method: body.method,
        on_behalf_of_user: 1,
        created_by: identity.user.id,
        created_at: new Date().toISOString(),
        revoked_at: null,
      })
      .execute();
    return { id };
  });
  app.delete("/api/admin/delegations/:id", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const grant = await db
      .selectFrom("delegated_grant")
      .selectAll()
      .where("id", "=", (req.params as any).id)
      .executeTakeFirst();
    if (!grant) return reply.code(404).send({ error: "not_found" });
    const membership = identity.memberships.find((item) => item.workspace_id === grant.workspace_id);
    if (!membership || !["owner", "admin"].includes(membership.role)) return reply.code(403).send({ error: "workspace_admin_required" });
    await db.updateTable("delegated_grant").set({ revoked_at: new Date().toISOString() }).where("id", "=", grant.id).execute();
    return { ok: true };
  });
  app.post("/api/plugins/:id/:method", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const body = (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as {
      workspaceId?: string;
      spaceIds?: string[];
      allSpaces?: boolean;
      payload?: unknown;
    };
    if (!body.workspaceId || !identity.memberships.some((m) => m.workspace_id === body.workspaceId))
      return reply.code(403).send({ error: "workspace_forbidden" });
    if ((req.params as any).id === "dispatch" && (req.params as any).method === "config.get") return { value: { gatewayUrl: config.gatewayUrl } };
    const pluginId = (req.params as any).id as string;
    const method = (req.params as any).method as string;
    const installed = await db
      .selectFrom("installed_plugin")
      .select("manifest_json")
      .where("id", "=", pluginId)
      .where("status", "!=", "uninstalled")
      .executeTakeFirst();
    let rpc: PluginManifest["rpc"][number] | undefined;
    try {
      rpc = installed ? (JSON.parse(installed.manifest_json) as PluginManifest).rpc.find((entry) => entry.method === method) : undefined;
    } catch {
      return reply.code(503).send({ error: "plugin_policy_unavailable", message: "Installed plugin policy is unavailable" });
    }
    if (rpc?.admin === "superadmin" && !identity.user.is_superadmin)
      return reply.code(403).send({ error: "superadmin_required", message: "Console superadmin required" });
    const auditPolicyUpdate = pluginId === "engage" && method === "settings.update" ? identity.user.id : null;
    try {
      const value = await processes.invoke(
        pluginId,
        { userId: identity.user.id, workspaceId: body.workspaceId, spaceIds: body.allSpaces === false ? body.spaceIds : undefined },
        method,
        body.payload ?? {},
      );
      if (auditPolicyUpdate) await audit(auditPolicyUpdate, `${pluginId}.policy.updated`, { workspaceId: body.workspaceId });
      return { value };
    } catch (error) {
      // Plugin RPCs fail with typed HostErrors (`{ code, message }`): keep the code as the error and map it to an HTTP
      // status like the API-key gateway does, so a plugin's validation/not-found failures are not reported as outages.
      const host = error as { code?: unknown; message?: unknown; retryable?: unknown };
      const code = typeof host.code === "string" ? host.code : "";
      const message = typeof host.message === "string" ? host.message : error instanceof Error ? error.message : String(error);
      const status = hostHttpStatus(code, host.retryable === true);
      return reply.code(status).send({ error: code || message, message, ...(code ? { code } : {}) });
    }
  });

  for (const asset of [
    { file: "ui.js", type: "text/javascript" },
    { file: "ui.css", type: "text/css" },
  ]) {
    app.get(`/plugin-assets/:id/${asset.file}`, async (req, reply) => {
      const identity = await user(req, reply);
      if (!identity) return;
      const row = await db
        .selectFrom("installed_plugin")
        .selectAll()
        .where("id", "=", (req.params as any).id)
        .where("status", "!=", "uninstalled")
        .executeTakeFirst();
      if (!row) return reply.code(404).send({ error: "not_found" });
      const { resolveInstalledArtifact } = await import("../installer/local.js");
      const resolved = await resolveInstalledArtifact(row.artifact_root ?? row.source);
      const entry = asset.file === "ui.js" ? resolved.uiEntry : resolved.stylesEntry;
      if (resolved.digest !== row.artifact_digest || !entry) return reply.code(409).send({ error: "artifact_integrity_failed" });
      const requestedVersion = (req.query as { v?: unknown }).v;
      const versioned = typeof requestedVersion === "string" && requestedVersion === row.artifact_digest;
      reply.header("etag", `"${row.artifact_digest}"`).header("vary", "cookie");
      if (req.headers["if-none-match"] === `"${row.artifact_digest}"`) return reply.code(304).send();
      return (
        reply
          // Unversioned requests revalidate. A verified artifact digest makes the
          // URL immutable for both browser HTTP cache and the console worker.
          .header("cache-control", versioned ? "private, max-age=31536000, immutable" : "private, no-cache")
          .type(asset.type)
          .send(await fs.readFile(entry))
      );
    });
  }
  // Per-plugin sidebar icon (manifest `ui.icon`, an SVG inside the package). Served as an image only: the CSP sandbox
  // stops any script in a hand-crafted SVG from running if the URL is opened directly.
  app.get("/plugin-assets/:id/icon.svg", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const row = await db
      .selectFrom("installed_plugin")
      .selectAll()
      .where("id", "=", (req.params as any).id)
      .executeTakeFirst();
    if (!row) return reply.code(404).send({ error: "not_found" });
    const { resolveInstalledArtifact } = await import("../installer/local.js");
    const resolved = await resolveInstalledArtifact(row.artifact_root ?? row.source);
    if (resolved.digest !== row.artifact_digest) return reply.code(409).send({ error: "artifact_integrity_failed" });
    if (!resolved.iconEntry || !/\.svg$/i.test(resolved.iconEntry)) return reply.code(404).send({ error: "icon_not_found" });
    const requestedVersion = (req.query as { v?: unknown }).v;
    const versioned = typeof requestedVersion === "string" && requestedVersion === row.artifact_digest;
    reply.header("etag", `"${row.artifact_digest}"`).header("vary", "cookie");
    if (req.headers["if-none-match"] === `"${row.artifact_digest}"`) return reply.code(304).send();
    return reply
      .header("cache-control", versioned ? "private, max-age=31536000, immutable" : "private, no-cache")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header("x-content-type-options", "nosniff")
      .type("image/svg+xml")
      .send(await fs.readFile(resolved.iconEntry));
  });
  app.get("/api/openapi.json", async (req, reply) => {
    const identity = await user(req, reply);
    if (!identity) return;
    const rows = await db.selectFrom("installed_plugin").select(["manifest_json"]).where("status", "!=", "uninstalled").execute();
    const manifests = rows.map((row) => JSON.parse(row.manifest_json)).filter((manifest) => manifest.http?.routes?.length);
    const { generateCombinedOpenApi } = await import("../gateway/openapi.js");
    const forwardedProtocol = String(req.headers["x-forwarded-proto"] ?? "")
      .split(",")[0]
      .trim();
    const protocol = forwardedProtocol === "http" || forwardedProtocol === "https" ? forwardedProtocol : config.publicScheme;
    const origin = `${protocol}://${req.headers.host ?? new URL(config.consoleUrl).host}`;
    return reply
      .header("cache-control", "no-store")
      .header("content-disposition", 'inline; filename="twodb-openapi.json"')
      .send(generateCombinedOpenApi(manifests, origin));
  });

  const pwaManifest = path.join(import.meta.dirname, "../../webapp/dist/manifest.webmanifest");
  const manifestHandler = async (_req: any, reply: any) =>
    reply
      .type("application/manifest+json")
      .header("cache-control", "no-cache")
      .send(await fs.readFile(pwaManifest));
  app.get("/manifest.webmanifest", manifestHandler);

  const assetsDir = path.join(import.meta.dirname, "../../webapp/dist");
  if (existsSync(assetsDir))
    await app.register((await import("@fastify/static")).default, {
      root: assetsDir,
      prefix: "/assets/",
      decorateReply: false,
      wildcard: false,
      setHeaders: (response, filePath) => {
        response.header("cache-control", "no-cache");
        if (filePath.endsWith("/sw.js")) {
          response.header("service-worker-allowed", "/");
          response.type("text/javascript");
        }
        if (filePath.endsWith(".webmanifest")) response.type("application/manifest+json");
      },
    });
  app.setNotFoundHandler(async (req, reply) => {
    const pathname = new URL(req.url, config.consoleUrl).pathname;
    // Older library builds emitted a hashed entry stub which imported main.js.
    // Preserve those already-installed shells by directing only the stable
    // entry alias (not arbitrary chunks) to the current full entry bundle.
    if (["GET", "HEAD"].includes(req.method) && /^\/assets\/main-[A-Za-z0-9_-]+\.js$/.test(pathname))
      return reply.code(307).header("cache-control", "no-store").header("location", "/assets/main.js").send();
    // SPA history routes return HTML; asset paths never do. In particular an
    // obsolete lazy chunk must not be interpreted as an HTML module script.
    const staticAsset = pathname.startsWith("/assets/") || pathname.startsWith("/plugin-assets/") || /\.[a-z0-9]+$/i.test(pathname);
    if (req.method === "GET" && !pathname.startsWith("/api/") && !staticAsset) return reply.type("text/html").send(consoleIndex(config));
    return reply.code(404).type("application/json").header("cache-control", "no-store").send({ error: "not_found" });
  });
  await registerRecordingStorageGateway(app, { db, config, storage: recordingStorage });
  await registerPluginGateway(app, { db, keys: apiKeys, signer, processes, registry });
  await registerBrowserHttp(app, { db, auth, signer, processes });
  await registerStorageBrowser(app, { db, config, user });
  registerShellPreferences(app, { db, user, jsonBody });
  app.addHook("onClose", async () => {
    await localWatcher?.close();
    await processes.close();
  });
  return { app, processes, registry, keyring, apiKeys, localWatcher };
}

function consoleIndex(config: ConsoleConfig) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TwoDB Console</title><link rel="manifest" href="/assets/manifest.webmanifest"><link rel="stylesheet" href="/assets/styles.css"></head><body><div id="root"></div><script>window.__TWODB_CONFIG__=${JSON.stringify({ consoleUrl: config.consoleUrl, domain: config.domain }).replace(/</g, "\\u003c")}</script><script type="module" src="/assets/main.js"></script></body></html>`;
}
