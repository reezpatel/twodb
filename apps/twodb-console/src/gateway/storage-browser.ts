import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomId } from "../crypto.js";
import type { ConsoleDatabase } from "../db/schema.js";
import type { ConsoleConfig } from "../config.js";
import { createStorageBrowser, StorageBrowserError, type StorageBrowser, type StorageRoot } from "../storage/browser.js";

export interface SessionIdentity {
  user: { id: string; is_superadmin: number };
  memberships: { workspace_id: string; role: string }[];
}

export interface StorageBrowserDeps {
  db: ConsoleDatabase;
  config: ConsoleConfig;
  /** Session user + memberships, or null (the caller has already sent the 401). */
  user: (req: FastifyRequest, reply: FastifyReply) => Promise<SessionIdentity | null>;
}

const UPLOAD_LIMIT = 64 * 1024 * 1024;

const parseBody = (req: FastifyRequest): Record<string, unknown> => {
  const raw = req.body;
  if (raw === undefined || raw === null) return {};
  if (typeof raw === "string" || Buffer.isBuffer(raw)) return JSON.parse(String(raw || "{}"));
  if (typeof raw === "object") return raw as Record<string, unknown>;
  return {};
};

/**
 * Session-authenticated storage browser for the console UI (the Storage view).
 *  - browse root defaults to the caller's workspace prefix; superadmins may pass `root=bucket` to see everything;
 *  - reads need workspace membership; uploads/deletes need owner or admin;
 *  - every write is audit-logged with the resolved key and root.
 */
export async function registerStorageBrowser(root: FastifyInstance, deps: StorageBrowserDeps): Promise<{ storage: StorageBrowser }> {
  const { db, config, user } = deps;
  const storage = createStorageBrowser(config);
  // Encapsulated scope: uploads arrive as raw Buffers for every content type (the built-in text/json
  // parsers would otherwise hand over strings), and the body limit is raised for object uploads only.
  await root.register(async (app) => {
    app.removeAllContentTypeParsers();
    app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: UPLOAD_LIMIT }, (_req, body, done) => done(null, body));

    const browser = async (req: FastifyRequest, reply: FastifyReply, write = false) => {
      const identity = await user(req, reply);
      if (!identity) return null;
      const query = req.query as Record<string, string | undefined>;
      const workspaceId = String(query.workspaceId ?? (req.method === "GET" ? "" : parseBody(req).workspaceId) ?? "");
      const membership = identity.memberships.find((item) => item.workspace_id === workspaceId);
      if (!membership) {
        await reply.code(403).send({ error: "workspace_forbidden" });
        return null;
      }
      const canWrite = ["owner", "admin"].includes(membership.role);
      if (write && !canWrite) {
        await reply.code(403).send({ error: "workspace_admin_required" });
        return null;
      }
      let scope: StorageRoot;
      try {
        scope = storage.resolveRoot({ superadmin: Boolean(identity.user.is_superadmin), root: query.root });
      } catch (error) {
        await reply.code(403).send({ error: error instanceof Error ? error.message : "forbidden" });
        return null;
      }
      return { identity, workspaceId, root: scope, canWrite };
    };
    const audit = (identity: SessionIdentity, workspaceId: string, action: string, metadata: Record<string, unknown>) =>
      db
        .insertInto("audit_event")
        .values({
          id: randomId(),
          actor_user_id: identity.user.id,
          plugin_id: null,
          action,
          metadata_json: JSON.stringify({ workspaceId, ...metadata }),
          created_at: new Date().toISOString(),
        })
        .execute();
    const fail = (reply: FastifyReply, error: unknown) => {
      if (error instanceof StorageBrowserError) {
        const status =
          error.code === "not_found" ? 404 : error.code === "forbidden" ? 403 : error.code === "too_large" ? 413 : error.code === "invalid_prefix" ? 400 : 502;
        return reply.code(status).send({ error: error.code, message: error.message });
      }
      throw error;
    };

    app.get("/api/storage/info", async (req, reply) => {
      const ctx = await browser(req, reply);
      if (!ctx) return;
      return {
        root: ctx.root,
        canWrite: ctx.canWrite,
        bucket: config.s3.bucket,
        endpoint: config.s3.endpoint,
        region: config.s3.region,
        workspacePrefix: `workspace/${ctx.workspaceId}/`,
      };
    });

    app.get("/api/storage/objects", async (req, reply) => {
      const ctx = await browser(req, reply);
      if (!ctx) return;
      const query = req.query as Record<string, string | undefined>;
      try {
        return await storage.list(ctx.root, ctx.workspaceId, String(query.prefix ?? ""), query.cursor ?? null);
      } catch (error) {
        return fail(reply, error);
      }
    });

    app.get("/api/storage/object", async (req, reply) => {
      const ctx = await browser(req, reply);
      if (!ctx) return;
      const query = req.query as Record<string, string | undefined>;
      try {
        const object = await storage.get(ctx.root, ctx.workspaceId, String(query.key ?? ""));
        reply.header("cache-control", "no-store");
        reply.type(object.contentType);
        if (query.download === "1") {
          const safeName = object.metadata.name.replace(/[^\w.\- ]+/g, "_") || "object";
          reply.header("content-disposition", `attachment; filename="${safeName}"`);
        }
        // Stream, never buffer: objects can be far larger than any JSON body limit.
        return reply.send(object.body);
      } catch (error) {
        return fail(reply, error);
      }
    });

    app.put("/api/storage/object", async (req, reply) => {
      const ctx = await browser(req, reply, true);
      if (!ctx) return;
      const key = String((req.query as Record<string, string | undefined>).key ?? "");
      const body = req.body;
      if (!Buffer.isBuffer(body)) return reply.code(400).send({ error: "invalid_body", message: "Upload body is required" });
      try {
        const entry = await storage.put(ctx.root, ctx.workspaceId, key, body, String(req.headers["content-type"] ?? "application/octet-stream"));
        await audit(ctx.identity, ctx.workspaceId, "storage.object_uploaded", { root: ctx.root, key, size: entry.size });
        reply.header("cache-control", "no-store");
        return { ok: true, object: entry };
      } catch (error) {
        return fail(reply, error);
      }
    });

    app.delete("/api/storage/object", async (req, reply) => {
      const ctx = await browser(req, reply, true);
      if (!ctx) return;
      const key = String((req.query as Record<string, string | undefined>).key ?? "");
      try {
        await storage.delete(ctx.root, ctx.workspaceId, key);
        await audit(ctx.identity, ctx.workspaceId, "storage.object_deleted", { root: ctx.root, key });
        return { ok: true };
      } catch (error) {
        return fail(reply, error);
      }
    });
  });
  return { storage };
}

export type { StorageRoot };

