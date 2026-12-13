import type * as http from "node:http";
import type { PublicHttpContext } from "@twodb/plugin-sdk/server";
import { headersFor, resolveRequest } from "./engine/match.js";
import { safeHeaderValue } from "./engine/paths.js";
import { blobKey } from "./blobs.js";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import type { LiveSite, SiteResolver } from "./resolver.js";
import { siteStorage, type SiteStorage } from "./storage.js";
import type { BlobStore } from "./blobs.js";

/** Headers a site may never override, because the plugin or the proxy owns them. */
const BLOCKED_HEADERS = new Set([
  "content-length",
  "transfer-encoding",
  "connection",
  "content-encoding",
  "host",
  "set-cookie",
  "upgrade",
  "keep-alive",
  "te",
  "trailer",
]);

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
  `<body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#444">` +
  `<div style="text-align:center"><h1 style="margin:0 0 .25em">${title}</h1><p style="margin:0">${body}</p></div></body>`;

export interface PublicContext extends PublicHttpContext {
  /** A plugin-signed invocation for one workspace — what object storage needs, since a visitor is not a user. */
  invocationFor: (workspaceId: string) => PluginInvocation;
}

/**
 * Serves one published site for one host: host → active version → file, honouring the version's redirects, rewrites,
 * header rules and 404 page. Every decision a site can make lives in `engine/match.ts`; this function only speaks HTTP.
 */
export function createPublicHandler(deps: {
  resolver: SiteResolver;
  blobs: BlobStore;
  /** Overridden by tests to bind storage without a console; production uses the plugin's signed invocation. */
  storageFor?: (context: PublicContext, invocation: PluginInvocation) => SiteStorage;
}) {
  const storageFor = deps.storageFor ?? ((context: PublicContext, invocation: PluginInvocation) => siteStorage(context.runWith, invocation));
  return async (request: http.IncomingMessage, response: http.ServerResponse, context: PublicContext) => {
    const send404 = (title: string, body: string) =>
      response
        .writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
        .end(page(title, body));

    if (request.method !== "GET" && request.method !== "HEAD")
      return response.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" }).end("method not allowed");

    const live: LiveSite | null = await context.run(deps.resolver.forHost(context.host)).catch(() => null);
    if (!live) return send404("Nothing here yet", "No site is published on this address.");

    let pathname: string;
    try {
      pathname = decodeURIComponent(context.path).replace(/\/{2,}/g, "/");
    } catch {
      return response.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("bad request");
    }
    if (pathname.includes("\0")) return response.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("bad request");
    const query = context.query.toString();
    const search = query ? `?${query}` : "";

    const res = resolveRequest(pathname, live.files, live.config, search);
    if (res.kind === "redirect") return response.writeHead(res.status, { location: res.location, "cache-control": "no-cache" }).end();
    if (res.kind === "notfound") return send404("404", "Page not found.");

    const { file } = res;
    const etag = `"${file.sha256.slice(0, 32)}"`;
    const isHtml = file.contentType.startsWith("text/html");
    const headers: Record<string, string> = {
      "content-type": file.contentType,
      etag,
      "x-content-type-options": "nosniff",
      "x-publish-version": String(live.versionNumber),
      "cache-control": res.status === 404 ? "no-cache" : isHtml ? "public, max-age=0, must-revalidate" : "public, max-age=3600",
    };
    for (const [k, v] of Object.entries(headersFor(pathname, live.config))) if (!BLOCKED_HEADERS.has(k) && safeHeaderValue(v)) headers[k] = v;

    if (res.status === 200 && request.headers["if-none-match"]?.split(",").some((t) => t.trim() === etag || t.trim() === `W/${etag}`))
      return response.writeHead(304, { etag }).end();

    let localPath: string;
    try {
      const invocation = context.invocationFor(live.workspaceId);
      const storage = storageFor(context, invocation);
      localPath = await deps.blobs.localPath(file.sha256, async () => Buffer.from(await storage.get(blobKey(live.siteId, file.sha256))));
    } catch {
      return response.writeHead(502, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("file temporarily unavailable");
    }
    headers["content-length"] = String(file.size);
    response.writeHead(res.status, headers);
    if (request.method === "HEAD") return response.end();
    await new Promise<void>((resolve, reject) => {
      const stream = deps.blobs.stream(localPath);
      stream.once("error", reject);
      stream.once("end", resolve);
      stream.pipe(response);
    }).catch(() => response.destroy());
  };
}
