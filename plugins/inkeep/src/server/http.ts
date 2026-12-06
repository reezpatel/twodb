// Raw HTTP routes declared in plugin.json `http.routes` (no `rpc` target): binary asset streams
// served from plugin object storage. The console gateway authenticates the workspace API key and
// pipes the request unbuffered to the private socket — this handler owns the body and the response.
import type * as http from "node:http";
import { Effect } from "effect";
import { PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;

const CACHE = "private, max-age=86400";

const fail = (response: http.ServerResponse, status: number, code: string, message = code) => {
  if (response.headersSent) return void response.destroy();
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify({ error: { code, message } }));
};

const sendBytes = (response: http.ServerResponse, body: Uint8Array, contentType: string) => {
  response.writeHead(200, {
    "content-type": contentType,
    "content-length": String(body.byteLength),
    "cache-control": CACHE,
    "x-content-type-options": "nosniff",
  });
  response.end(Buffer.from(body));
};

/** One asset row: storage key + recorded content type. */
const pinAsset = (run: Run, workspaceId: string, pinId: string, kind: "image" | "favicon" | "media") => {
  const keyColumn = kind === "image" ? "image_key" : kind === "favicon" ? "favicon_key" : "media_key";
  const typeColumn = kind === "image" ? "image_content_type" : kind === "favicon" ? "favicon_content_type" : "media_content_type";
  return run(
    Effect.map(
      PluginDatabase.pipe(
        Effect.flatMap((sql) =>
          sql<{ key: string | null; content_type: string | null }>`
            select ${sql(keyColumn)} as key, ${sql(typeColumn)} as content_type
            from pin where workspace_id = ${workspaceId} and id = ${pinId} limit 1`,
        ),
      ),
      (rows) => rows[0] ?? null,
    ),
  );
};

const bookmarkFavicon = (run: Run, workspaceId: string, bookmarkId: string) =>
  run(
    Effect.map(
      PluginDatabase.pipe(
        Effect.flatMap((sql) =>
          sql<{ key: string | null; content_type: string | null }>`
            select favicon_key as key, favicon_content_type as content_type
            from bookmark where workspace_id = ${workspaceId} and id = ${bookmarkId} limit 1`,
        ),
      ),
      (rows) => rows[0] ?? null,
    ),
  );

/**
 * GET /pins/:id/{image,favicon,media} and GET /bookmarks/:id/favicon — streams the stored bytes
 * with the recorded content type. 404 when the pin/bookmark or its asset doesn't exist.
 */
export async function inkeepHttp(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; run: Run },
): Promise<void> {
  // The request arrives at the private socket as /http/<path>?… (the gateway prepends HTTP_GATEWAY_PREFIX).
  const raw = new URL(request.url ?? "/", "http://internal");
  const path = raw.pathname.replace(/^\/http(?=\/|$)/, "") || "/";
  const workspaceId = context.invocation.actor.workspaceId;

  if (request.method !== "GET") return void fail(response, 405, "method_not_allowed");

  const pinAssetMatch = path.match(/^\/pins\/([^/]+)\/(image|favicon|media)$/);
  if (pinAssetMatch) {
    const [, pinId, kind] = pinAssetMatch;
    try {
      const row = await pinAsset(context.run, workspaceId, decodeURIComponent(pinId!), kind as "image" | "favicon" | "media");
      if (!row?.key || !row.content_type) return void fail(response, 404, "not_found", "no asset");
      const download = await context.run(Effect.flatMap(PluginClient, (client) => client.storage.get(row.key!)));
      return void sendBytes(response, download.content, row.content_type);
    } catch {
      return void fail(response, 404, "not_found");
    }
  }

  const bookmarkMatch = path.match(/^\/bookmarks\/([^/]+)\/favicon$/);
  if (bookmarkMatch) {
    try {
      const row = await bookmarkFavicon(context.run, workspaceId, decodeURIComponent(bookmarkMatch[1]!));
      if (!row?.key || !row.content_type) return void fail(response, 404, "not_found", "no asset");
      const download = await context.run(Effect.flatMap(PluginClient, (client) => client.storage.get(row.key!)));
      return void sendBytes(response, download.content, row.content_type);
    } catch {
      return void fail(response, 404, "not_found");
    }
  }

  return void fail(response, 404, "not_found", "no such route");
}

