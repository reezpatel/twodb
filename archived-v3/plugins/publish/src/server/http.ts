import type * as http from "node:http";
import { Effect } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";

/** Reads a request body up to `limit` bytes; `null` when it exceeds the cap. */
const readBody = (request: http.IncomingMessage, limit: number): Promise<Buffer | null> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        request.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.once("end", () => resolve(Buffer.concat(chunks)));
    request.once("error", reject);
  });

const fail = (response: http.ServerResponse, status: number, code: string, message = code) => {
  if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { code, message } }));
};

/** HTTP status for a typed plugin failure, mirroring what the console does for RPC errors. */
export const statusFor = (code: string) => {
  if (code.endsWith("_not_found")) return 404;
  if (["too_large", "invalid_input", "bad_zip", "empty_zip", "duplicate_path", "bad_path", "invalid_config", "missing_content"].includes(code)) return 400;
  if (["space_forbidden", "permission_denied"].includes(code)) return 403;
  if (["conflict", "domain_taken", "version_finalized", "version_draft", "version_active", "version_empty"].includes(code)) return 409;
  return 500;
};

export interface ZipRouteContext {
  /** Runs an Effect with the gateway-verified caller invocation in scope. */
  run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;
  path: string;
  query: URLSearchParams;
}

/**
 * Raw zip upload. The console gateway authenticates the API key and pipes the request straight here, so a large archive
 * never gets buffered by the console. Path: `POST /apps/publish/api/sites/<siteId>/zip?message=…&activate=false`.
 */
export function createZipRoute(deps: {
  maxZipBytes: () => Effect.Effect<number, HostError, any>;
  publish: (siteId: string, bytes: Buffer, options: { message: string | null; activate: boolean }) => Effect.Effect<unknown, HostError, any>;
}) {
  return async (request: http.IncomingMessage, response: http.ServerResponse, context: ZipRouteContext) => {
    if (request.method !== "POST") return fail(response, 405, "method_not_allowed", "use POST");
    const match = /^\/sites\/([^/]+)\/zip$/.exec(context.path);
    if (!match) return fail(response, 404, "not_found", "no such route");

    let limit: number;
    try {
      limit = await context.run(deps.maxZipBytes());
    } catch {
      return fail(response, 500, "settings_unavailable");
    }
    const bytes = await readBody(request, limit);
    if (!bytes) return fail(response, 413, "too_large", `the zip exceeds ${Math.round(limit / 1048576)} MB`);

    const message = context.query.get("message");
    const activate = context.query.get("activate") !== "false";
    try {
      const result = await context.run(deps.publish(decodeURIComponent(match[1]!), bytes, { message, activate }));
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(result));
    } catch (error) {
      const code = typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "zip_publish_failed";
      const detail = typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : code;
      fail(response, statusFor(code), code, detail);
    }
  };
}
