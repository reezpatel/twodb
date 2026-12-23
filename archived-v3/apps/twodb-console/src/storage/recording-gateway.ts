import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Readable } from "node:stream";
import { HostError } from "@twodb/plugin-protocol";
import type { ConsoleDatabase } from "../db/schema.js";
import type { ConsoleConfig } from "../config.js";
import { S3AuthError, verifyRecordingRequest } from "./recording-auth.js";
import { parseRecordingScope } from "./recording-scope.js";
import { RecordingStorageService } from "./recording-storage.js";

export const RECORDING_STORAGE_PATH = "/apps/toolkit/recording-storage/";

function xml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply
    .code(status)
    .type("application/xml")
    .send(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${xml(code)}</Code><Message>${xml(message)}</Message></Error>`);
}

function httpError(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof S3AuthError) return { status: error.status, code: error.status === 400 ? "InvalidRequest" : "AccessDenied", message: error.message };
  if (error instanceof HostError) {
    const status =
      error.code === "storage_not_found" ? 404 : error.code === "permission_denied" ? 403 : error.code === "invalid_size" ? 400 : error.retryable ? 502 : 400;
    return { status, code: status === 404 ? "NoSuchKey" : status === 403 ? "AccessDenied" : "InvalidRequest", message: error.message };
  }
  return { status: 502, code: "InternalError", message: "Recording storage operation failed" };
}

async function bodyBuffer(request: FastifyRequest, max = 2 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.raw) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > max) throw new S3AuthError(400, "Request body is too large");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function objectHeaders(
  reply: FastifyReply,
  value: { size: number; contentType: string; etag: string | null; lastModified: string | null; contentRange?: string; acceptRanges?: string },
) {
  reply
    .header("content-type", value.contentType)
    .header("content-length", value.contentRange ? undefined : value.size)
    .header("accept-ranges", value.acceptRanges ?? "bytes");
  if (value.etag) reply.header("etag", value.etag);
  if (value.lastModified) reply.header("last-modified", new Date(value.lastModified).toUTCString());
  if (value.contentRange) reply.header("content-range", value.contentRange);
}

function parseParts(value: Buffer): Array<{ PartNumber: number; ETag: string }> {
  const text = value.toString("utf8");
  if (text.length > 2 * 1024 * 1024) throw new S3AuthError(400, "Multipart completion document is too large");
  const parts: Array<{ PartNumber: number; ETag: string }> = [];
  for (const match of text.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
    const part = match[1]!;
    const number = Number(/<PartNumber>(\d+)<\/PartNumber>/.exec(part)?.[1]);
    const etag = /<ETag>([\s\S]*?)<\/ETag>/.exec(part)?.[1]?.trim();
    if (!Number.isInteger(number) || number < 1 || number > 10000 || !etag) throw new S3AuthError(400, "Invalid multipart completion document");
    parts.push({ PartNumber: number, ETag: etag.replace(/&quot;/g, '"').replace(/&amp;/g, "&") });
  }
  if (!parts.length) throw new S3AuthError(400, "Multipart completion document has no parts");
  return parts;
}

/** Register a deliberately narrow S3 API, authenticated by per-instance SigV4 credentials. */
export async function registerRecordingStorageGateway(
  root: FastifyInstance,
  deps: { db: ConsoleDatabase; config: ConsoleConfig; storage: RecordingStorageService },
): Promise<void> {
  const { storage } = deps;
  await root.register(async (app) => {
    app.addContentTypeParser("*", (_request, payload, done) => done(null, payload));
    app.route({ method: ["GET", "HEAD", "PUT", "POST", "DELETE"], url: `${RECORDING_STORAGE_PATH}*`, handler });
  });

  async function handler(req: FastifyRequest, reply: FastifyReply) {
    try {
      const rawPath = (req.raw.url ?? req.url).split("?", 1)[0]!;
      if (!rawPath.startsWith(RECORDING_STORAGE_PATH)) return fail(reply, 404, "NoSuchBucket", "Unknown recording endpoint");
      const remainder = rawPath.slice(RECORDING_STORAGE_PATH.length);
      const slash = remainder.indexOf("/");
      if (slash <= 0) return fail(reply, 404, "NoSuchBucket", "Recording scope or bucket is missing");
      const scopeId = remainder.slice(0, slash);
      const bucketAndKey = remainder.slice(slash + 1);
      const bucketSlash = bucketAndKey.indexOf("/");
      const bucket = bucketSlash < 0 ? bucketAndKey : bucketAndKey.slice(0, bucketSlash);
      if (bucket !== "attendee") return fail(reply, 404, "NoSuchBucket", "Unknown recording bucket");
      const encodedKey = bucketSlash < 0 ? "" : bucketAndKey.slice(bucketSlash + 1);
      let key = "";
      try {
        key = decodeURIComponent(encodedKey);
      } catch {
        return fail(reply, 400, "InvalidURI", "Invalid recording key");
      }
      if (key.length > 900 || key.includes("\0") || key.includes("\\") || key.split("/").some((part) => part === "." || part === ".."))
        return fail(reply, 400, "InvalidURI", "Recording key must be a safe relative path");
      verifyRecordingRequest(req.raw, scopeId, deps.config.authSecret);
      const scope = await storage.authorize(scopeId);
      const url = new URL(req.raw.url ?? req.url, "http://recording-storage");
      const uploadId = url.searchParams.get("uploadId");
      const isMultipartCreate = url.searchParams.has("uploads");
      const isList = !key && (req.method === "GET" || req.method === "HEAD");
      const contentLength = req.headers["content-length"] === undefined ? undefined : Number(req.headers["content-length"]);
      if (contentLength !== undefined && (!Number.isSafeInteger(contentLength) || contentLength < 0))
        return fail(reply, 400, "InvalidRequest", "Invalid content length");

      if (isList) {
        if (req.method === "HEAD") return reply.code(200).send();
        if (url.searchParams.get("list-type") !== "2") return fail(reply, 501, "NotImplemented", "Only ListObjectsV2 is supported");
        const result = await storage.list(scope, url.searchParams.get("prefix") ?? "", url.searchParams.get("continuation-token") ?? undefined);
        const contents = result.objects
          .map(
            (item) =>
              `<Contents><Key>${xml(item.key)}</Key><LastModified>${xml(item.lastModified ?? "")}</LastModified><ETag>${xml(item.etag ?? "")}</ETag><Size>${item.size}</Size></Contents>`,
          )
          .join("");
        return reply
          .type("application/xml")
          .send(
            `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>attendee</Name><Prefix>${xml(url.searchParams.get("prefix") ?? "")}</Prefix><KeyCount>${result.objects.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>${result.truncated}</IsTruncated>${result.nextCursor ? `<NextContinuationToken>${xml(result.nextCursor)}</NextContinuationToken>` : ""}${contents}</ListBucketResult>`,
          );
      }

      if (req.method === "PUT" && isMultipartCreate) return fail(reply, 400, "InvalidRequest", "Use POST to create a multipart upload");
      if (req.method === "POST" && isMultipartCreate) {
        if (!key) return fail(reply, 400, "InvalidRequest", "A key is required");
        const upload = await storage.createMultipart(scope, key, req.headers["content-type"]);
        return reply
          .code(200)
          .type("application/xml")
          .send(
            `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>attendee</Bucket><Key>${xml(key)}</Key><UploadId>${xml(upload)}</UploadId></InitiateMultipartUploadResult>`,
          );
      }

      if (uploadId) {
        if (!key) return fail(reply, 400, "InvalidRequest", "A key is required");
        if (req.method === "PUT") {
          if (contentLength === undefined) return fail(reply, 411, "MissingContentLength", "A content length is required");
          const partNumber = Number(url.searchParams.get("partNumber"));
          if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) return fail(reply, 400, "InvalidArgument", "Invalid part number");
          const etag = await storage.uploadPart(scope, key, uploadId, partNumber, req.raw, contentLength);
          return reply.code(200).header("etag", etag).send();
        }
        if (req.method === "POST") {
          const parts = parseParts(await bodyBuffer(req));
          const result = await storage.completeMultipart(scope, key, uploadId, parts);
          return reply
            .code(200)
            .type("application/xml")
            .send(
              `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Location>${xml(result.location ?? "")}</Location><Bucket>attendee</Bucket><Key>${xml(key)}</Key><ETag>${xml(result.etag ?? "")}</ETag></CompleteMultipartUploadResult>`,
            );
        }
        if (req.method === "DELETE") {
          await storage.abortMultipart(scope, key, uploadId);
          return reply.code(204).send();
        }
        return fail(reply, 501, "NotImplemented", "This multipart operation is not supported");
      }

      if (!key) return fail(reply, 400, "InvalidRequest", "A recording key is required");
      if (req.method === "PUT") {
        if (contentLength === undefined) return fail(reply, 411, "MissingContentLength", "A content length is required");
        if (req.headers["x-amz-copy-source"]) return fail(reply, 501, "NotImplemented", "CopyObject is not supported");
        const result = await storage.upload(scope, key, req.raw, contentLength, req.headers["content-type"]);
        return reply
          .code(200)
          .header("etag", result.etag ?? "")
          .send();
      }
      if (req.method === "HEAD") {
        const result = await storage.head(scope, key);
        objectHeaders(reply, result);
        return reply.code(200).send();
      }
      if (req.method === "GET") {
        const result = await storage.download(scope, key, req.headers.range);
        objectHeaders(reply, result.metadata);
        if (result.status === 206 && result.metadata.contentRange) {
          const match = /bytes\s+(\d+)-(\d+)\//.exec(result.metadata.contentRange);
          if (match) reply.header("content-length", Number(match[2]) - Number(match[1]) + 1);
        }
        return reply.code(result.status).send(result.body as Readable);
      }
      if (req.method === "DELETE") {
        await storage.delete(scope, key);
        return reply.code(204).send();
      }
      return fail(reply, 405, "MethodNotAllowed", "Unsupported recording operation");
    } catch (error) {
      const result = httpError(error);
      return fail(reply, result.status, result.code, result.message);
    }
  }
}
