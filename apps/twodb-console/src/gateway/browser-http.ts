import * as http from "node:http";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HTTP_GATEWAY_PREFIX, AuthHeaders, matchHttpPath, type PluginManifest } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import { requireUser } from "../identity/auth.js";
import { requestContext, validateMembership, type InvocationSigner } from "../security/invocation.js";
import type { PluginProcesses } from "../runtime/processes.js";

export const BROWSER_HTTP_PREFIX = "/api/plugin-http/";
const DEFAULT_BODY = 32 * 1024 * 1024;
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
  AuthHeaders.token,
  AuthHeaders.invocation,
]);
const STRIP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "set-cookie", "set-cookie2", "proxy-authenticate", "trailer"]);
const errorBody = (code: string, message: string) => ({ error: { code, message } });

/**
 * Browser-facing raw HTTP for plugins that serve whole web apps to iframes (e.g. Decode's code-server editor):
 * `ALL /api/plugin-http/<plugin-id>/<workspace-id>/<plugin path…>`.
 *  - Authenticated by the console session cookie (iframes cannot set headers); the user must be a workspace member.
 *  - Only plugins that opt in with `protocol.browserHttpPaths` and only those declared paths exist.
 *  - The plugin receives a signed `user` invocation (workspace from the URL, Spaces from `?spaceIds=` on the request,
 *    otherwise every Space) — never the cookie/authorization headers.
 *  - State-changing methods must be same-origin (Sec-Fetch-Site / Origin check) on top of the SameSite cookie.
 *  - The body and response are piped unbuffered over the plugin's private socket like the API-key gateway.
 */
export async function registerBrowserHttp(
  root: FastifyInstance,
  deps: { db: ConsoleDatabase; auth: Parameters<typeof requireUser>[0]; signer: InvocationSigner; processes: PluginProcesses },
) {
  const { db, auth, signer, processes } = deps;
  await root.register(async (app) => {
    app.removeAllContentTypeParsers();
    app.addContentTypeParser("*", (_req, payload, done) => done(null, payload));

    const handler = async (req: FastifyRequest, reply: FastifyReply) => {
      const send = (status: number, code: string, message: string) => reply.code(status).header("cache-control", "no-store").send(errorBody(code, message));
      const url = new URL(req.url, "http://console");
      const rest = url.pathname.slice(BROWSER_HTTP_PREFIX.length);
      const parts = rest.split("/");
      let pluginId: string;
      let workspaceId: string;
      try {
        pluginId = decodeURIComponent(parts[0] ?? "");
        workspaceId = decodeURIComponent(parts[1] ?? "");
      } catch {
        return send(400, "invalid_path", "Invalid path");
      }
      const rawPath = `/${parts.slice(2).join("/")}`;
      let path: string;
      try {
        path = decodeURIComponent(rawPath);
      } catch {
        return send(400, "invalid_path", "Invalid path");
      }
      if (!pluginId || !workspaceId || path.includes("\0") || path.includes("\\") || path.split("/").some((s) => s === ".." || s === "."))
        return send(400, "invalid_path", "Invalid path");
      path = rawPath.replace(/\/{2,}/g, "/");

      const running = processes.get(pluginId);
      const manifest = running?.manifest as PluginManifest | undefined;
      if (!running || !manifest || manifest.trust !== "internal" || !(manifest.protocol.browserHttpPaths ?? []).some((pattern) => matchHttpPath(pattern, path)))
        return send(404, "not_found", "No such route");

      const unsafe = !["GET", "HEAD"].includes(req.method);
      if (unsafe) {
        const site = req.headers["sec-fetch-site"];
        const origin = req.headers.origin;
        if (site && site !== "same-origin") return send(403, "cross_site", "Cross-site request refused");
        if (origin && origin !== "null" && new URL(origin).host !== req.headers.host) return send(403, "cross_site", "Cross-site request refused");
      }

      const identity = await requireUser(auth, db, new Headers(req.headers as Record<string, string>));
      if (!identity) return send(401, "unauthorized", "Sign in to the console first");
      if (!identity.memberships.some((m) => m.workspace_id === workspaceId)) return send(403, "workspace_forbidden", "Workspace access denied");
      const spaceIds = (url.searchParams.get("spaceIds") ?? "").split(",").filter(Boolean);
      const invocation = signer.issue(requestContext({ userId: identity.user.id, workspaceId, spaceIds, targetPluginId: pluginId }));
      try {
        await validateMembership(db, invocation);
      } catch {
        return send(403, "workspace_forbidden", "Workspace or Space access denied");
      }

      const declared = Number(req.headers["content-length"] ?? 0);
      if (declared > DEFAULT_BODY) return send(413, "payload_too_large", "Request body too large");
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
          outHeaders["x-content-type-options"] = "nosniff";
          out.writeHead(response.statusCode ?? 502, outHeaders);
          response.pipe(out);
          response.once("error", () => out.destroy());
        },
      );
      let received = 0;
      raw.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > DEFAULT_BODY && !upstream.destroyed) {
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
      out.once("close", () => {
        if (!out.writableEnded) upstream.destroy();
      });
      raw.pipe(upstream);
    };
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) app.route({ method, url: `${BROWSER_HTTP_PREFIX}*`, handler });
  });
}
