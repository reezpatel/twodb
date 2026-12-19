import * as http from "node:http";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Cause, Effect, Exit } from "effect";
import { HTTP_GATEWAY_PREFIX, HostError, matchHttpPath, httpPathParams, AuthHeaders, type HttpRoute, type PluginManifest } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import type { ApiKeyRecord, ApiKeyService } from "./api-keys.js";
import { presentedKey } from "./api-keys.js";
import { requestContext, validateMembership, type InvocationSigner } from "../security/invocation.js";
import type { PluginProcesses } from "../runtime/processes.js";
import type { RuntimeRegistry } from "../runtime/registry.js";

export const GATEWAY_PREFIX = "/apps/";
const DEFAULT_BODY = 10 * 1024 * 1024;
/** Hop-by-hop and credential headers never reach a plugin. */
const STRIP_REQUEST = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "authorization",
  "x-api-key",
  "cookie",
  "proxy-authorization",
  "te",
  "trailer",
]);
const STRIP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "set-cookie", "proxy-authenticate", "trailer"]);

/** Reads a request body up to `limit` bytes, never holding more than that in memory. */
function readCapped(stream: http.IncomingMessage, limit: number): Promise<Buffer | "too_large"> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        stream.removeAllListeners("data");
        stream.resume();
        resolve("too_large");
        return;
      }
      chunks.push(chunk);
    });
    stream.once("end", () => resolve(Buffer.concat(chunks)));
    stream.once("error", reject);
  });
}

const errorBody = (code: string, message: string) => ({ error: { code, message } });
const NOT_FOUND = new Set([
  "not_found",
  "method_not_found",
  "no_connection",
  "account_not_found",
  "category_not_found",
  "txn_not_found",
  "budget_not_found",
  "envelope_not_found",
  "envelope_alloc_not_found",
  "goal_not_found",
  "goal_contribution_not_found",
  "holding_not_found",
  "liability_not_found",
  "folder_not_found",
  "message_not_found",
  "contact_not_found",
]);
const CONFLICT = new Set(["name_taken", "in_use", "conflict", "folder_name_conflict", "contact_email_conflict"]);
const statusFor = (code: string) =>
  NOT_FOUND.has(code)
    ? 404
    : code === "invalid_input" || code === "invalid_topic"
      ? 400
      : code === "permission_denied" || code === "space_forbidden"
        ? 403
        : CONFLICT.has(code)
          ? 409
          : code === "deadline_exceeded" || code === "upstream_timeout"
            ? 504
            : code === "plugin_unavailable"
              ? 503
              : 502;

/**
 * Plugin HTTP gateway: `/apps/<plugin-id>/<path>` for routes a plugin declares in `plugin.json` `http.routes`.
 *  - authenticated by workspace API key (`Authorization: Bearer twodb_sk_…` or `x-api-key`), never by browser cookies;
 *  - the key's workspace/Space/plugin scope becomes a signed `automation` invocation — the plugin can't be handed any other;
 *  - `rpc` routes map query/JSON body → plugin method → JSON (or a verbatim `{status,contentType,body}` envelope);
 *  - routes without `rpc` are piped unbuffered over the plugin's private socket (SSE, binary, multipart).
 * Only declared routes exist: an undeclared path is a 404 even for a valid key.
 */
export async function registerPluginGateway(
  root: FastifyInstance,
  deps: { db: ConsoleDatabase; keys: ApiKeyService; signer: InvocationSigner; processes: PluginProcesses; registry: RuntimeRegistry },
) {
  const { db, keys, signer, processes, registry } = deps;
  // Encapsulated: the console's global body parsers buffer requests, which would drain the stream before a streaming route
  // can pipe it. Inside this scope no parser consumes the body — handlers either pipe it or read it with a size cap.
  await root.register(async (app) => {
    app.removeAllContentTypeParsers();
    app.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
    register(app);
  });

  function register(app: FastifyInstance) {
    const manifestOf = (pluginId: string) => processes.get(pluginId)?.manifest as PluginManifest | undefined;

    const handler = async (req: FastifyRequest, reply: FastifyReply) => {
      const send = (status: number, code: string, message: string) => reply.code(status).header("cache-control", "no-store").send(errorBody(code, message));
      const url = new URL(req.url, "http://gateway");
      const rest = url.pathname.slice(GATEWAY_PREFIX.length);
      const slash = rest.indexOf("/");
      const pluginId = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash));
      const path = slash < 0 ? "/" : rest.slice(slash).replace(/\/{2,}/g, "/");
      if (path.split("/").some((segment) => segment === ".." || segment === ".")) return send(400, "invalid_path", "Invalid path");

      const key = await keys.authenticate(presentedKey(req.headers));
      if (!key) {
        reply.header("www-authenticate", 'Bearer realm="twodb"');
        return send(401, "invalid_api_key", "Missing or invalid API key");
      }
      if (key.pluginIds.length && !key.pluginIds.includes(pluginId)) return send(403, "plugin_not_allowed", "API key is not allowed to use this plugin");
      const manifest = manifestOf(pluginId);
      const route = manifest?.http?.routes.find((candidate) => candidate.method === req.method && matchHttpPath(candidate.path, path));
      if (!manifest || !route) return send(404, "not_found", "No such route");

      const invocation = signer.issue(
        requestContext({ kind: "automation", userId: key.createdBy, workspaceId: key.workspaceId, spaceIds: key.spaceIds, targetPluginId: pluginId }),
      );
      try {
        await validateMembership(db, invocation);
      } catch {
        return send(403, "workspace_forbidden", "Workspace or Space access denied");
      }
      return route.rpc ? rpcRoute(req, reply, route, url, invocation, pluginId, path) : streamRoute(req, reply, route, url, invocation, pluginId, path);
    };

    const rpcRoute = async (
      req: FastifyRequest,
      reply: FastifyReply,
      route: HttpRoute,
      url: URL,
      invocation: ReturnType<InvocationSigner["issue"]>,
      pluginId: string,
      path: string,
    ) => {
      let payload: unknown = {};
      if (req.method === "GET" || req.method === "DELETE") payload = Object.fromEntries(url.searchParams);
      else {
        const body = await readCapped(req.raw, route.maxBodyBytes ?? DEFAULT_BODY);
        if (body === "too_large") return reply.code(413).send(errorBody("payload_too_large", "Request body too large"));
        if (body.length) {
          try {
            payload = JSON.parse(body.toString("utf8"));
          } catch {
            return reply.code(400).send(errorBody("invalid_json", "Request body must be JSON"));
          }
        }
      }
      // The route manifest explicitly declares query types; no generic string-to-number guessing.
      if (route.query && (req.method === "GET" || req.method === "DELETE") && typeof payload === "object" && payload !== null) {
        for (const [key, type] of Object.entries(route.query)) {
          const value = (payload as Record<string, unknown>)[key];
          if (type === "number" && value !== undefined) {
            if (
              typeof value !== "string" ||
              !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) ||
              !Number.isFinite(Number(value)) ||
              !Number.isSafeInteger(Number(value))
            )
              return reply.code(400).send(errorBody("invalid_input", `Query parameter ${key} must be a non-negative safe number`));
            (payload as Record<string, unknown>)[key] = Number(value);
          }
        }
      }
      // Wildcard route values are the plugin's path params; they take precedence over body/query
      // fields so a client cannot smuggle a different id than the routed one.
      const pathParams = httpPathParams(route.path, path);
      if (Object.keys(pathParams).length) payload = { ...(typeof payload === "object" && payload !== null ? payload : {}), ...pathParams };
      // `runPromiseExit` + squash: a typed plugin failure (HostError keeps its code) must reach the status mapping
      // below as itself. `runPromise` rejects with Effect's FiberFailure wrapper, which hid every plugin-thrown
      // `invalid_input`/`not_found` behind a 503 `plugin_unavailable`.
      try {
        const exit = await Effect.runPromiseExit(registry.invoke(pluginId, invocation, route.rpc!, payload));
        if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
        const value = exit.value;
        reply.header("cache-control", "no-store");
        if (route.response === "envelope") {
          const envelope = value as { status?: number; contentType?: string; body?: unknown };
          return reply
            .code(Number.isInteger(envelope.status) ? envelope.status! : 200)
            .type(envelope.contentType ?? "application/json")
            .send(typeof envelope.body === "string" || Buffer.isBuffer(envelope.body) ? envelope.body : JSON.stringify(envelope.body ?? null));
        }
        return reply.send(value);
      } catch (error) {
        const host = error as Partial<HostError>;
        const code = typeof host.code === "string" ? host.code : "plugin_unavailable";
        return reply.code(statusFor(code)).send(errorBody(code, typeof host.message === "string" ? host.message.slice(0, 300) : "Plugin request failed"));
      }
    };

    const streamRoute = (
      req: FastifyRequest,
      reply: FastifyReply,
      route: HttpRoute,
      url: URL,
      invocation: ReturnType<InvocationSigner["issue"]>,
      pluginId: string,
      path: string,
    ) => {
      const running = processes.get(pluginId);
      if (!running) return reply.code(503).send(errorBody("plugin_unavailable", "Plugin is not running"));
      const limit = route.maxBodyBytes ?? DEFAULT_BODY;
      const declared = Number(req.headers["content-length"] ?? 0);
      if (declared > limit) return reply.code(413).send(errorBody("payload_too_large", "Request body too large"));

      // The body is piped, not buffered: take over the raw socket from Fastify.
      reply.hijack();
      const raw = req.raw;
      const out = reply.raw;
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(raw.headers)) if (!STRIP_REQUEST.has(name) && typeof value === "string") headers[name] = value;
      headers.host = "localhost";
      headers[AuthHeaders.token] = running.token;
      headers[AuthHeaders.invocation] = Buffer.from(JSON.stringify(invocation)).toString("base64url");
      const upstream = http.request(
        { socketPath: running.socketPath, path: `${HTTP_GATEWAY_PREFIX}${path.replace(/^\//, "")}${url.search}`, method: req.method, headers },
        (response) => {
          const outHeaders: http.OutgoingHttpHeaders = {};
          for (const [name, value] of Object.entries(response.headers)) if (!STRIP_RESPONSE.has(name) && value !== undefined) outHeaders[name] = value;
          outHeaders["cache-control"] ??= "no-store";
          // SSE must not be coalesced by reverse proxies.
          if (String(response.headers["content-type"] ?? "").includes("text/event-stream")) outHeaders["x-accel-buffering"] = "no";
          out.writeHead(response.statusCode ?? 502, outHeaders);
          response.pipe(out);
          response.once("error", () => out.destroy());
        },
      );
      let received = 0;
      raw.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > limit && !upstream.destroyed) {
          upstream.destroy();
          if (!out.headersSent)
            out.writeHead(413, { "content-type": "application/json" }).end(JSON.stringify(errorBody("payload_too_large", "Request body too large")));
          raw.destroy();
        }
      });
      upstream.once("error", () => {
        if (!out.headersSent)
          out.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify(errorBody("plugin_unavailable", "Plugin request failed")));
        else out.destroy();
      });
      // Client went away (e.g. aborted generation): stop the upstream so the provider call is cancelled.
      out.once("close", () => {
        if (!out.writableEnded) upstream.destroy();
      });
      raw.pipe(upstream);
    };

    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) app.route({ method, url: `${GATEWAY_PREFIX}*`, handler });
  }
}
export type { ApiKeyRecord };
