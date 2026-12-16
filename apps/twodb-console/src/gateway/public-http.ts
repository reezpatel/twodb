import * as http from "node:http";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AuthHeaders, PUBLIC_GATEWAY_PREFIX, PublicHeaders } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import type { PluginProcesses } from "../runtime/processes.js";
import { createHostClassifier } from "./host-router.js";

/** Hop-by-hop and console-owned headers never forwarded in either direction. */
const STRIP_REQUEST = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "x-twodb-plugin-token",
  "x-twodb-plugin-invocation",
  "x-twodb-public-host",
  "x-twodb-public-proto",
]);
const STRIP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "trailer"]);

/** How long the "who holds the catch-all" answer is reused before the database is asked again. */
const HOLDER_TTL_MS = 5_000;

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
  `<body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#555">` +
  `<div style="text-align:center"><h1 style="margin:0 0 .25em;font-size:1.5rem">${title}</h1><p style="margin:0">${body}</p></div></body>`;

/**
 * The console's public front door. A request whose Host is not the console's own `SITE_URL` belongs to the installed
 * plugin that holds the catch-all claim; it is proxied to that plugin anonymously over its private socket. A host nobody
 * serves gets a plain 404 page — never the console SPA, never an API error.
 *
 * Registered as an `onRequest` hook so it applies to every path (a published site owns `/`, `/api/…`, everything) before
 * Fastify routing, body parsing or console authentication can claim the request.
 */
export function registerPublicHost(app: FastifyInstance, deps: { db: ConsoleDatabase; processes: PluginProcesses; siteUrl: string }) {
  const classify = createHostClassifier(deps.siteUrl);
  let cached: { at: number; holder: string | null } | null = null;

  const holder = async (): Promise<string | null> => {
    if (cached && Date.now() - cached.at < HOLDER_TTL_MS) return cached.holder;
    const row = await deps.db.selectFrom("installed_plugin").select("id").where("public_host", "=", 1).where("status", "!=", "uninstalled").executeTakeFirst();
    const id = row?.id ?? null;
    // A stopped holder is still the holder: it answers nothing, and another plugin must not silently take its hosts.
    cached = { at: Date.now(), holder: id };
    return id;
  };

  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    const route = classify(req.raw);
    if (route.kind === "console") return;
    // Take the raw socket: no Fastify routing, no body parser, no console auth.
    reply.hijack();
    const raw = req.raw;
    const out = reply.raw;
    const send = (status: number, title: string, body: string) =>
      out
        .writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
        .end(page(title, body));

    const pluginId = await holder();
    if (!pluginId) return send(404, "Nothing here yet", "No site is published on this address.");
    const running = deps.processes.get(pluginId);
    if (!running)
      return out
        .writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "30" })
        .end("site temporarily unavailable");

    const url = raw.url ?? "/";
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(raw.headers)) if (!STRIP_REQUEST.has(name) && typeof value === "string") headers[name] = value;
    headers.host = "localhost";
    headers[AuthHeaders.token] = running.token;
    headers[PublicHeaders.host] = route.host;
    headers[PublicHeaders.proto] =
      String(raw.headers["x-forwarded-proto"] ?? "")
        .split(",")[0]
        ?.trim() || "https";

    const upstream = http.request(
      { socketPath: running.socketPath, path: `${PUBLIC_GATEWAY_PREFIX}${url.replace(/^\//, "")}`, method: raw.method, headers },
      (response) => {
        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(response.headers)) if (!STRIP_RESPONSE.has(name) && value !== undefined) outHeaders[name] = value;
        out.writeHead(response.statusCode ?? 502, outHeaders);
        response.pipe(out);
        response.once("error", () => out.destroy());
      },
    );
    upstream.once("error", () => {
      if (!out.headersSent) out.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end("site temporarily unavailable");
      else out.destroy();
    });
    // The visitor left: stop the plugin request instead of letting it run to completion.
    out.once("close", () => {
      if (!out.writableEnded) upstream.destroy();
    });
    raw.pipe(upstream);
  });
}
