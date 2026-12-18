// Raw HTTP routes declared in plugin.json `http.routes` (no `rpc` target): binary asset streams
// served from plugin object storage. The console gateway authenticates the workspace API key and
// pipes the request unbuffered to the private socket — this handler owns the body and the response.
import type * as http from "node:http";
import { Effect, Stream } from "effect";
import { PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { scopeOf } from "./scope.js";

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;

const CACHE = "private, max-age=86400";

const fail = (response: http.ServerResponse, status: number, code: string, message = code) => {
  if (response.headersSent) return void response.destroy();
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify({ error: { code, message } }));
};

const sendJson = (response: http.ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  response.end(JSON.stringify(body));
};

/** Node request → Effect Stream of bytes; aborts the stream if the client disconnects. */
const requestBody = (request: http.IncomingMessage) =>
  Stream.fromAsyncIterable(request[Symbol.asyncIterator](), (error) => new Error(`upload aborted: ${error instanceof Error ? error.message : String(error)}`));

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

  // PUT /uploads/:id — the raw media body for a reservation made with POST /uploads. Streamed
  // straight into object storage (never buffered), so a 50 MB screenshot neither crosses the
  // gateway as base64 nor sits in plugin memory.
  const uploadMatch = path.match(/^\/uploads\/([^/]+)$/);
  if (uploadMatch && request.method === "PUT") {
    const uploadId = decodeURIComponent(uploadMatch[1]!);
    const contentType = String(request.headers["content-type"] ?? "").split(";")[0]!.trim();
    const declared = Number(request.headers["content-length"] ?? "");
    if (!Number.isFinite(declared) || declared <= 0) return void fail(response, 411, "length_required", "content-length is required");
    const outcome = await context
      .run(
        Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        const sc = scopeOf(context.invocation);
        const upload = yield* repo.getUpload(sql, sc, uploadId);
        if (!upload) return { status: 404 as const, code: "not_found", message: "unknown upload" };
        if (upload.status !== "pending") return { status: 409 as const, code: "upload_not_writable", message: `upload is ${upload.status}` };
        if (upload.expires_at && upload.expires_at.getTime() < Date.now()) return { status: 410 as const, code: "upload_expired", message: "upload expired; create a new one" };
        if (declared !== Number(upload.size)) return { status: 400 as const, code: "upload_size_mismatch", message: `expected ${upload.size} bytes, got ${declared}` };
        if (contentType !== upload.content_type) return { status: 400 as const, code: "upload_type_mismatch", message: `expected ${upload.content_type}, got ${contentType}` };
          yield* (yield* PluginClient).storage.putStream(upload.key, requestBody(request), { expectedSize: declared, contentType });
          yield* repo.completeUpload(sql, upload.id);
          return { status: 200 as const, body: { uploadId: upload.id, size: declared, contentType } };
        }),
      )
      .catch((error: unknown) => {
        // A typed HostError from storage (e.g. `size_mismatch` when the body was short) is the
        // client's problem; anything else is ours.
        const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "upload_failed";
        const message = error instanceof Error ? error.message : String(error);
        const status = /size_mismatch|invalid_storage_request|mismatch/i.test(code + message) ? 400 : 502;
        return { status: status as 400 | 502, code, message };
      });
    if ("body" in outcome) return void sendJson(response, outcome.status, outcome.body);
    return void fail(response, outcome.status, outcome.code, outcome.message);
  }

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

