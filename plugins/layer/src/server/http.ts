// Raw HTTP routes declared in plugin.json `http.routes` (no `rpc` target): multipart upload,
// asset/icon image streams. The console gateway authenticates the workspace API key and pipes
// the request unbuffered to the private socket — this handler owns the body and the response.
import type * as http from "node:http";
import { Effect, Stream } from "effect";
import { PluginClient } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { LayerRepository } from "./repository.js";
import { iconSvg } from "./icons.js";
import { GROUP_STYLES, SHAPES } from "../shared/shapes.js";
import { CARDINALITIES, EDGE_KINDS } from "../shared/model.js";
import { ulid } from "ulid";

const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);
const PREFIX = "layer/";

/** Folder layout required by the product: layer/{workspaceId}/{boardId}/{assetId} (plugin storage is plugin-scoped). */
const assetKey = (workspaceId: string, boardId: string, assetId: string) => `${PREFIX}${workspaceId}/${boardId}/${assetId}`;

const fail = (response: http.ServerResponse, status: number, code: string, message = code) => {
  if (!response.headersSent) response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { code, message } }));
};

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;

export function layerHttp(request: http.IncomingMessage, response: http.ServerResponse, context: { invocation: PluginInvocation; run: Run }): void {
  // The request arrives at the private socket as /http/<path>?… (the gateway prepends HTTP_GATEWAY_PREFIX).
  const raw = new URL(request.url ?? "/", "http://internal");
  const url = new URL(`${raw.pathname.replace(/^\/http(?=\/|$)/, "") || "/"}${raw.search}`, "http://internal");
  const workspaceId = context.invocation.actor.workspaceId;

  if (url.pathname === "/healthz") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, app: "layer" }));
    return;
  }

  if (url.pathname === "/icons/*" || /^\/icons\/[^/]+\/[^/]+$/.test(url.pathname)) {
    const parts = url.pathname.split("/").filter(Boolean);
    const set = parts[1] ?? "";
    const name = (parts[2] ?? "").replace(/\.svg$/, "");
    const color = url.searchParams.get("color") ?? undefined;
    const svg = iconSvg(set, name, color && color.length <= 30 ? color : undefined);
    if (!svg) return fail(response, 404, "icon_not_found");
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "private, max-age=86400" });
    response.end(svg);
    return;
  }

  if (url.pathname === "/assets/*" || /^\/assets\/[^/]+$/.test(url.pathname)) {
    const assetId = url.pathname.split("/").filter(Boolean)[1] ?? "";
    void (async () => {
      try {
        const repo = await context.run(LayerRepository);
        const asset = await context.run(repo.getAsset(assetId, workspaceId));
        const client = await context.run(PluginClient);
        await context.run(
          Effect.scoped(
            Effect.gen(function* () {
              const download = yield* client.storage.getStream(asset.key);
              response.writeHead(200, {
                "content-type": asset.contentType,
                "cache-control": "private, max-age=3600",
                // SVG uploads can carry script; never let them execute when opened directly.
                "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                "x-content-type-options": "nosniff",
              });
              yield* Stream.runForEach(download.stream, (chunk) => Effect.sync(() => response.write(chunk)));
              response.end();
            }),
          ),
        );
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (typeof code === "string") return fail(response, 404, code);
        fail(response, 500, "asset_read_failed");
      }
    })();
    return;
  }

  // Multipart upload: POST /boards/:id/assets
  const upload = url.pathname.match(/^\/boards\/([^/]+)\/assets$/);
  if (upload && request.method === "POST") {
    void (async () => {
      const boardId = decodeURIComponent(upload[1]!);
      const repo = await context.run(LayerRepository);
      const client = await context.run(PluginClient);
      try {
        const board = await context.run(repo.getBoardRow(boardId, workspaceId));
        if (board.kind !== "diagram") return fail(response, 400, "not_a_diagram_board");
        const { filename, contentType, bytes } = await readMultipartFile(request);
        if (!IMAGE_TYPES.has(contentType)) return fail(response, 415, "unsupported_type", `allowed: ${[...IMAGE_TYPES].join(", ")}`);
        if (bytes.length > MAX_ASSET_BYTES) return fail(response, 413, "too_large", "max 10 MB");
        const id = ulid();
        const key = assetKey(workspaceId, boardId, id);
        // 10 MB cap: a plain put is fine (no multipart streaming needed).
        await context.run(client.storage.put(key, new Uint8Array(bytes), contentType));
        const asset = await context.run(
          repo.createAsset({ boardId, workspaceId, key, contentType, size: bytes.length, name: filename, actor: actorOf(context.invocation) }),
        );
        response.writeHead(201, { "content-type": "application/json" });
        response.end(JSON.stringify(asset));
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (typeof code === "string") return fail(response, 404, code);
        fail(response, 500, "upload_failed");
      }
    })();
    return;
  }

  fail(response, 404, "not_found", "No such route");
}

const actorOf = (invocation: PluginInvocation): string =>
  invocation.actor.kind === "automation" ? `agent:${invocation.actor.userId ?? "unknown"}` : `user:${invocation.actor.userId ?? "unknown"}`;

/** Reads the first file part of a multipart/form-data body (field name `file`). */
async function readMultipartFile(request: http.IncomingMessage): Promise<{ filename: string; contentType: string; bytes: Buffer }> {
  const contentTypeHeader = String(request.headers["content-type"] ?? "");
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentTypeHeader);
  if (!boundaryMatch) throw Object.assign(new Error("multipart boundary missing"), { code: "file_required" });
  const boundary = `--${boundaryMatch[1] ?? boundaryMatch[2]}`;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  if (body.length > MAX_ASSET_BYTES + 64 * 1024) throw Object.assign(new Error("too large"), { code: "too_large" });

  const start = body.indexOf(boundary);
  if (start < 0) throw Object.assign(new Error("no boundary"), { code: "file_required" });
  // Parse parts: headers end at \r\n\r\n, part ends at the next boundary.
  let cursor = start + boundary.length;
  for (;;) {
    // skip to after the boundary line (\r\n or --)
    const lineEnd = body.indexOf("\r\n", cursor);
    if (lineEnd < 0 || body.subarray(cursor, lineEnd).toString() === "--") break;
    cursor = lineEnd + 2;
    const headerEnd = body.indexOf("\r\n\r\n", cursor);
    if (headerEnd < 0) break;
    const headers = body.subarray(cursor, headerEnd).toString();
    const next = body.indexOf(boundary, headerEnd + 4);
    if (next < 0) break;
    const content = body.subarray(headerEnd + 4, next - 2); // strip trailing \r\n before boundary
    const nameMatch = /name="([^"]*)"/i.exec(headers);
    if (nameMatch?.[1] === "file") {
      const fileMatch = /filename="([^"]*)"/i.exec(headers);
      const typeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headers);
      return {
        filename: (fileMatch?.[1] ?? "").slice(0, 200),
        contentType: (typeMatch?.[1] ?? "application/octet-stream").trim().toLowerCase(),
        bytes: content,
      };
    }
    cursor = next + boundary.length;
  }
  throw Object.assign(new Error("missing file field"), { code: "file_required" });
}

/** The catalog payload (also served as the `catalog.get` RPC). */
export const catalogPayload = () => ({
  shapes: SHAPES.map((s) => ({ pack: s.pack, id: s.id, label: s.label, width: s.w, height: s.h })),
  groupStyles: GROUP_STYLES,
  edgeKinds: [...EDGE_KINDS],
  cardinalities: [...CARDINALITIES],
  iconSets: [
    { prefix: "logos", name: "Logos (tech + AWS)", license: "CC0" },
    { prefix: "gcp", name: "Google Cloud", license: "Apache-2.0" },
    { prefix: "carbon", name: "Carbon (generic infrastructure)", license: "Apache-2.0" },
    { prefix: "mdi", name: "Material Design Icons", license: "Apache-2.0" },
  ],
});

