import type * as http from "node:http";
import { Effect } from "effect";
import type { HostError, PluginInvocation } from "@twodb/plugin-protocol";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import * as repo from "./repository.js";
import { sha256Hex } from "./secrets.js";
import * as store from "./store.js";
import { normalizePath } from "./storage/driver.js";

// Raw HTTP routes declared in plugin.json `http.routes` (no `rpc` target). The console gateway authenticates the
// workspace API key and pipes the request unbuffered to the private socket — this handler owns the body and the
// response (binary-safe). Two surfaces:
//   /s3/<storageId>/<key>     S3-compatible, access-key scoped (simplified auth, NOT SigV4)
//   /app/objects/<path>       app-file API: raw upload/download in the calling app's folder (x-twodb-app)
//   /shares/<token>           share-link download (machine link: the gateway still requires an API key)

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;

const MAX_BODY = 100 * 1024 * 1024;

const fail = (response: http.ServerResponse, status: number, code: string, message = code) => {
  if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { code, message } }));
};

const s3Error = (response: http.ServerResponse, status: number, code: string, message: string) => {
  if (!response.headersSent) response.writeHead(status, { "content-type": "application/xml" });
  response.end(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${xmlEscape(message)}</Message></Error>`);
};

export const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Reads the request body up to the cap; `null` when too large. */
const readBody = (request: http.IncomingMessage, limit = MAX_BODY): Promise<Buffer | null> =>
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

const hostErrorCode = (error: unknown): string =>
  typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "twodrive_failed";

// --- S3 surface ---------------------------------------------------------------------------------------------

interface Credentials {
  accessKeyId: string;
  secret: string;
}

/** Simplified auth: `x-amz-access-key-id` + `x-amz-secret` headers, `Authorization: AWS id:secret`, or query params. */
export const extractCredentials = (request: http.IncomingMessage, query: URLSearchParams): Credentials | null => {
  const h = request.headers;
  const id = (h["x-amz-access-key-id"] as string | undefined) ?? (h["x-amz-key"] as string | undefined);
  const secret = (h["x-amz-secret"] as string | undefined) ?? (h["x-amz-secret-key"] as string | undefined);
  if (id && secret) return { accessKeyId: id, secret };
  const auth = h.authorization;
  if (typeof auth === "string" && auth.startsWith("AWS ")) {
    const [accessKeyId, ...rest] = auth.slice(4).trim().split(":");
    if (accessKeyId && rest.length) return { accessKeyId, secret: rest.join(":") };
  }
  if (query.get("accessKeyId") && query.get("secret")) return { accessKeyId: query.get("accessKeyId")!, secret: query.get("secret")! };
  return null;
};

const verifyAccessKey = (sql: repo.Db, storageId: string, creds: Credentials) =>
  Effect.gen(function* () {
    const row = yield* repo.findAccessKey(sql, storageId, creds.accessKeyId);
    if (!row || row.secret_hash !== sha256Hex(creds.secret)) return false;
    // Fire-and-forget usage timestamp.
    yield* repo.touchAccessKey(sql, row.id).pipe(Effect.catchAll(() => Effect.void));
    return true;
  });

async function handleS3(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; run: Run },
  url: URL,
  rest: string[],
) {
  const storageId = rest[0] ?? "";
  const key = rest.slice(1).join("/");
  const sql = await context.run(PluginDatabase);
  const creds = extractCredentials(request, url.searchParams);
  if (!creds) return s3Error(response, 403, "AccessDenied", "Missing access key credentials");
  const authorized = await context.run(verifyAccessKey(sql, storageId, creds));
  if (!authorized) return s3Error(response, 403, "AccessDenied", "Invalid access key or secret");

  // The S3 surface is credential-scoped, not workspace-scoped: the access key IS the credential (it scopes to exactly
  // one virtual storage), so the workspace is resolved through the storage row.
  const storage = await context.run(repo.getStorageById(sql, storageId));
  if (!storage) return s3Error(response, 404, "NoSuchBucket", "Virtual storage not found");
  const resolved = await context.run(store.resolveStorage(sql, storage.workspace_id, storageId));
  if (!resolved) return s3Error(response, 404, "NoSuchBucket", "Virtual storage not found");

  // GET bucket = list objects (empty key, or explicit list-type/prefix).
  if (request.method === "GET" && (!key || url.searchParams.get("list-type") === "2" || url.searchParams.has("prefix"))) {
    const prefix = url.searchParams.get("prefix") ?? "";
    const rows = await context.run(repo.listEntriesLike(sql, storage.id, prefix));
    const files = rows.filter((r) => r.type === "file");
    const contents = files
      .map(
        (r) =>
          `    <Contents>\n      <Key>${xmlEscape(r.path)}</Key>\n      <LastModified>${r.updatedAt}</LastModified>\n      <Size>${r.size}</Size>\n      <ETag>${xmlEscape(r.etag ?? "")}</ETag>\n    </Contents>`,
      )
      .join("\n");
    response.writeHead(200, { "content-type": "application/xml" });
    return response.end(
      `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult>\n  <Name>${xmlEscape(storage.name)}</Name>\n  <Prefix>${xmlEscape(prefix)}</Prefix>\n  <KeyCount>${files.length}</KeyCount>\n${contents}\n</ListBucketResult>`,
    );
  }

  if (!key) return s3Error(response, 400, "InvalidRequest", "Object key required");

  if (request.method === "PUT") {
    const body = await readBody(request);
    if (!body) return s3Error(response, 413, "EntityTooLarge", "Object exceeds the 100 MB limit");
    if (body.length === 0) return s3Error(response, 400, "InvalidRequest", "Empty body");
    try {
      const entry = await context.run(store.putFile(sql, storage.workspace_id, resolved, key, body, { mimeType: typeOf(request) }));
      response.writeHead(200, { etag: `"${entry.etag ?? ""}"` });
      return response.end();
    } catch (error) {
      return s3Error(response, 500, "InternalError", hostErrorCode(error));
    }
  }

  if (request.method === "GET") {
    try {
      const file = await context.run(store.getFile(sql, resolved, key));
      response.writeHead(200, { "content-type": file.contentType, "content-length": String(file.body.length), etag: `"${file.entry.etag ?? ""}"` });
      return response.end(file.body);
    } catch {
      return s3Error(response, 404, "NoSuchKey", "The specified key does not exist");
    }
  }

  if (request.method === "DELETE") {
    try {
      await context.run(store.trashEntry(sql, resolved, key));
      response.writeHead(204);
      return response.end();
    } catch (error) {
      return s3Error(response, 500, "InternalError", hostErrorCode(error));
    }
  }

  return s3Error(response, 405, "MethodNotAllowed", `Method ${request.method} not supported`);
}

const typeOf = (request: http.IncomingMessage) => (typeof request.headers["content-type"] === "string" ? request.headers["content-type"] : undefined);

// --- app-file API --------------------------------------------------------------------------------------------

async function handleAppObject(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; run: Run },
  rest: string[],
) {
  const appId = String(request.headers["x-twodb-app"] ?? "").trim();
  if (!appId) return fail(response, 400, "app_id_required", "x-twodb-app header is required");
  const rel = await context.run(normalizePath(rest.join("/")));
  if (!rel) return fail(response, 400, "invalid_path", "object path required");
  const workspaceId = context.invocation.actor.workspaceId;
  const sql = await context.run(PluginDatabase);
  const target = await context.run(store.resolveAppStorage(sql, workspaceId, appId).pipe(Effect.catchAll((error) => Effect.fail(error))));
  const path = `${target.appFolder}/${rel}`;

  if (request.method === "PUT") {
    const body = await readBody(request);
    if (!body) return fail(response, 413, "payload_too_large", "Object exceeds the 100 MB limit");
    if (body.length === 0) return fail(response, 400, "invalid_input", "empty body");
    const entry = await context.run(store.putFile(sql, workspaceId, target.resolved, path, body, { mimeType: typeOf(request) }));
    response.writeHead(200, { "content-type": "application/json" });
    return response.end(JSON.stringify({ path: rel, fullPath: path, storageId: target.resolved.vs.id, size: entry.size }));
  }

  if (request.method === "GET") {
    const file = await context.run(store.getFile(sql, target.resolved, path));
    response.writeHead(200, { "content-type": file.contentType, "content-length": String(file.body.length) });
    return response.end(file.body);
  }

  return fail(response, 405, "method_not_allowed", `Method ${request.method} not supported`);
}

// --- share links ---------------------------------------------------------------------------------------------

async function handleShare(request: http.IncomingMessage, response: http.ServerResponse, context: { invocation: PluginInvocation; run: Run }, token: string) {
  if (request.method !== "GET") return fail(response, 405, "method_not_allowed", "Method not supported");
  const sql = await context.run(PluginDatabase);
  const share = await context.run(repo.getShareByToken(sql, token));
  if (!share) return fail(response, 404, "share_not_found", "share not found");
  if (share.expires_at && new Date(share.expires_at).getTime() < Date.now()) return fail(response, 410, "share_expired", "share link expired");
  const entry = await context.run(store.getEntryById(sql, share.entry_id));
  if (!entry || entry.deleted) return fail(response, 404, "share_not_found", "shared file is gone");
  const resolved = await context.run(store.resolveStorage(sql, share.workspace_id, share.virtual_storage_id));
  if (!resolved) return fail(response, 404, "share_not_found", "shared storage is gone");
  const file = await context.run(store.getFile(sql, resolved, entry.path));
  response.writeHead(200, {
    "content-type": file.contentType,
    "content-length": String(file.body.length),
    "content-disposition": `inline; filename="${entry.name.replace(/"/g, "")}"`,
  });
  response.end(file.body);
}

// --- dispatcher ----------------------------------------------------------------------------------------------

export function twodriveHttp(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; path: string; query: URLSearchParams; run: Run },
) {
  void (async () => {
    try {
      // The SDK strips the gateway's `/http` prefix: `context.path` is the plugin-relative path.
      const url = new URL(`${context.path}${context.query.size ? `?${context.query}` : ""}`, "http://internal");
      const segments = url.pathname
        .split("/")
        .filter(Boolean)
        .map((s) => decodeURIComponent(s));
      const [head, ...rest] = segments;
      if (head === "s3") return await handleS3(request, response, context, url, rest);
      if (head === "app" && rest[0] === "objects") return await handleAppObject(request, response, context, rest.slice(1));
      if (head === "shares") return await handleShare(request, response, context, rest[0] ?? "");
      return fail(response, 404, "not_found", "No such route");
    } catch (error) {
      const code = hostErrorCode(error);
      const status =
        code === "no_default_storage"
          ? 409
          : code.endsWith("_not_found") || code === "not_found"
            ? 404
            : code === "invalid_path" || code === "invalid_input"
              ? 400
              : 500;
      return fail(response, status, code, code === "twodrive_failed" || code === "storage_failed" ? "TwoDrive request failed" : code);
    }
  })();
}
