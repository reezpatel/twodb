import { createHash, createHmac } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { recordingScopeAccessKey, recordingScopeSecret, safeSecretEqual } from "./recording-scope.js";

/** Minimal AWS Signature Version 4 verification for the scoped S3 proxy. */
export interface VerifiedScope {
  scopeId: string;
  region: string;
}

export class S3AuthError extends Error {
  constructor(
    readonly status: number,
    message = "Invalid or expired recording-storage signature",
  ) {
    super(message);
  }
}

const hexHash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
/** URI encode each path segment without decoding/normalizing a different resource than the signer signed. */
const encodePath = (path: string) =>
  path
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
const encodeQuery = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function canonicalQuery(search: URLSearchParams): string {
  const pairs: Array<[string, string]> = [];
  for (const [key, value] of search) pairs.push([encodeQuery(key), encodeQuery(value)]);
  return pairs
    .sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

function parseAuthorization(value: string) {
  const match = /^AWS4-HMAC-SHA256\s+Credential=([^,]+),\s*SignedHeaders=([^,]+),\s*Signature=([a-f0-9]{64})$/.exec(value.trim());
  if (!match) throw new S3AuthError(403);
  const credential = match[1]!.split("/");
  if (credential.length !== 5 || credential[3] !== "s3" || credential[4] !== "aws4_request") throw new S3AuthError(403);
  return { accessKey: credential[0]!, date: credential[1]!, region: credential[2]!, signedHeaders: match[2]!.split(";"), signature: match[3]! };
}

/** Verifies a signed header request or an unexpired presigned URL. The returned region is only informational. */
export function verifyRecordingRequest(
  request: Pick<IncomingMessage, "headers" | "method" | "url">,
  scopeId: string,
  rootSecret: string,
  now = Date.now(),
): VerifiedScope {
  const url = new URL(request.url ?? "/", "http://recording-storage");
  const authorization = typeof request.headers.authorization === "string" ? request.headers.authorization : "";
  const query = url.searchParams;
  const isPresigned = query.has("X-Amz-Signature");
  const auth = isPresigned
    ? parseAuthorization(
        `AWS4-HMAC-SHA256 Credential=${query.get("X-Amz-Credential") ?? ""}, SignedHeaders=${query.get("X-Amz-SignedHeaders") ?? ""}, Signature=${query.get("X-Amz-Signature") ?? ""}`,
      )
    : parseAuthorization(authorization);
  if (!safeSecretEqual(auth.accessKey, recordingScopeAccessKey(scopeId))) throw new S3AuthError(403);
  // The signed-header list must be lowercase, sorted, and unique (AWS canonical request rules).
  if (
    !/^\d{8}$/.test(auth.date) ||
    !auth.region ||
    auth.signedHeaders.some((value) => !/^[a-z0-9-]+$/.test(value)) ||
    auth.signedHeaders.join(";") !== [...new Set(auth.signedHeaders)].sort().join(";") ||
    !auth.signedHeaders.includes("host")
  )
    throw new S3AuthError(403);
  const dateHeader = String(request.headers["x-amz-date"] ?? query.get("X-Amz-Date") ?? "");
  if (!/^\d{8}T\d{6}Z$/.test(dateHeader) || !dateHeader.startsWith(auth.date)) throw new S3AuthError(403);
  const timestamp = Date.parse(
    `${auth.date.slice(0, 4)}-${auth.date.slice(4, 6)}-${auth.date.slice(6, 8)}T${dateHeader.slice(9, 11)}:${dateHeader.slice(11, 13)}:${dateHeader.slice(13, 15)}Z`,
  );
  const expires = isPresigned ? Number(query.get("X-Amz-Expires")) : 900;
  if (!Number.isInteger(expires) || expires < 1 || expires > 3600) throw new S3AuthError(403);
  if (timestamp > now + 300_000 || timestamp + expires * 1000 < now) throw new S3AuthError(403);

  const contentSha = isPresigned
    ? String(query.get("X-Amz-Content-Sha256") ?? "UNSIGNED-PAYLOAD")
    : String(request.headers["x-amz-content-sha256"] ?? hexHash(""));
  if (contentSha.startsWith("STREAMING-")) throw new S3AuthError(400, "Streaming payload signatures are not supported");
  if (contentSha !== "UNSIGNED-PAYLOAD" && !/^[a-f0-9]{64}$/.test(contentSha)) throw new S3AuthError(400, "Invalid payload digest");

  const canonicalHeaders = auth.signedHeaders
    .map((name) => {
      const value = request.headers[name];
      if (value === undefined || Array.isArray(value)) throw new S3AuthError(403);
      return `${name}:${value.trim().replace(/\s+/g, " ")}\n`;
    })
    .join("");
  const signedQuery = new URLSearchParams();
  for (const [key, value] of query) if (key !== "X-Amz-Signature") signedQuery.append(key, value);
  const canonical = [
    request.method ?? "GET",
    encodePath(url.pathname),
    canonicalQuery(signedQuery),
    canonicalHeaders,
    auth.signedHeaders.join(";"),
    contentSha,
  ].join("\n");
  const credentialScope = `${auth.date}/${auth.region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${dateHeader}\n${credentialScope}\n${hexHash(canonical)}`;
  const secret = recordingScopeSecret(rootSecret, scopeId);
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secret}`, auth.date), auth.region), "s3"), "aws4_request");
  const expected = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  if (!safeSecretEqual(expected, auth.signature)) throw new S3AuthError(403);
  return { scopeId, region: auth.region };
}

export function verifyRecordingPayload(request: Pick<IncomingMessage, "headers">, body: Buffer): void {
  const digest = request.headers["x-amz-content-sha256"];
  if (typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest) && !safeSecretEqual(digest, hexHash(body)))
    throw new S3AuthError(400, "Payload digest mismatch");
}
