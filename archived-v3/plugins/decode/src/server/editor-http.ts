import type * as http from "node:http";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { Effect } from "effect";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { DecodeRepository } from "./repository.js";
import { DecodeRuntime } from "./runtime/services.js";

/**
 * Raw HTTP for the code-server editor iframe. The console serves it at
 * `/api/plugin-http/decode/<workspaceId>/sessions/<id>/editor/<path…>` (cookie-authenticated, `browserHttpPaths`) and
 * hands us the verified invocation. We proxy each request through dispatch `proxy.http` (runner → code-server on 8443)
 * and rewrite HTML so the workbench's sockets go straight to dispatch's `proxy-ws` (through the console) with
 * base64<->binary translation done by an injected WebSocket shim (see `buildShim`).
 */
export const EDITOR_PORT = 8443;
const MAX_BODY = 32 * 1024 * 1024;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "proxy-authenticate",
  "proxy-authorization",
  "content-length",
  "host",
  "cookie",
  "authorization",
  "x-api-key",
  "x-twodb-plugin-token",
  "x-twodb-plugin-invocation",
]);

type Run = <A>(effect: Effect.Effect<A, any, any>) => Promise<A>;
const EDITOR_PATH = /^\/sessions\/([^/]+)\/editor(\/.*)?$/;

export const matchEditorPath = (path: string) => EDITOR_PATH.exec(path);

const send = (response: http.ServerResponse, status: number, body: string | Buffer, headers: Record<string, string> = {}) => {
  if (response.headersSent) return void response.destroy();
  response.writeHead(status, { "cache-control": "no-store", ...headers });
  response.end(body);
};
const json = (response: http.ServerResponse, status: number, code: string, message: string) =>
  send(response, status, JSON.stringify({ error: { code, message } }), { "content-type": "application/json" });

async function readBody(request: http.IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Script injected right after `<head>`: replaces `WebSocket` for same-origin editor sockets. */
export function buildShim(config: { runner: string; workspaceId: string; spaceIds: string[]; prefix: string; port: number }, nonce?: string): string {
  const cfg = JSON.stringify(config).replace(/</g, "\\u003c");
  const body = `(() => {
  const cfg = ${cfg};
  const Native = window.WebSocket;
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const target = (url) => {
    try {
      const u = new URL(url, location.href);
      if (u.host !== location.host) return null;
      const i = u.pathname.lastIndexOf(cfg.prefix + "/");
      if (i < 0) return null;
      const sub = u.pathname.slice(i + cfg.prefix.length) + u.search;
      const q = new URLSearchParams({ port: String(cfg.port), path: sub, workspaceId: cfg.workspaceId, spaceIds: cfg.spaceIds.join(",") });
      return (location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/api/plugin-ws/dispatch/runners/" + encodeURIComponent(cfg.runner) + "/proxy-ws?" + q;
    } catch (e) { return null; }
  };
  class EditorSocket extends EventTarget {
    constructor(url, protocols) {
      const real = target(url);
      if (!real) return protocols === undefined ? new Native(url) : new Native(url, protocols);
      super();
      this.url = String(url); this.protocol = ""; this.extensions = ""; this.binaryType = "blob";
      this._handlers = {}; this._queue = Promise.resolve();
      const ws = (this._ws = new Native(real));
      ws.onopen = () => {
        this._ka = setInterval(() => { try { if (ws.readyState === 1) ws.send(""); } catch (e) {} }, 20000);
        this.dispatchEvent(new Event("open"));
      };
      ws.onmessage = (ev) => {
        let bytes;
        try { const bin = atob(String(ev.data)); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); } catch (e) { return; }
        this.dispatchEvent(new MessageEvent("message", { data: this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]) }));
      };
      ws.onerror = () => this.dispatchEvent(new Event("error"));
      ws.onclose = (ev) => { clearInterval(this._ka); this.dispatchEvent(new CloseEvent("close", { code: ev.code, reason: ev.reason, wasClean: ev.wasClean })); };
    }
    get readyState() { return this._ws.readyState; }
    get bufferedAmount() { return this._ws.bufferedAmount; }
    send(data) {
      const ws = this._ws;
      const enc = (bytes) => { if (ws.readyState === 1) ws.send(b64(bytes)); };
      if (typeof data === "string") return enc(new TextEncoder().encode(data));
      if (data instanceof ArrayBuffer) return enc(new Uint8Array(data));
      if (ArrayBuffer.isView(data)) return enc(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      if (data instanceof Blob) { this._queue = this._queue.then(() => data.arrayBuffer()).then((buf) => enc(new Uint8Array(buf))); return; }
      enc(new TextEncoder().encode(String(data)));
    }
    close(code, reason) { this._ws.close(code, reason); }
  }
  for (const [k, v] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) { EditorSocket[k] = v; EditorSocket.prototype[k] = v; }
  for (const name of ["open", "message", "error", "close"]) {
    Object.defineProperty(EditorSocket.prototype, "on" + name, {
      get() { return (this._handlers && this._handlers[name]) || null; },
      set(fn) { const h = (this._handlers ||= {}); if (h[name]) this.removeEventListener(name, h[name]); h[name] = typeof fn === "function" ? fn : null; if (h[name]) this.addEventListener(name, h[name]); },
    });
  }
  window.WebSocket = EditorSocket;
})();`;
  return `<script${nonce ? ` nonce="${nonce}"` : ""}>${body}</script>`;
}

/** Allow our injected inline script under the page's CSP: add its sha256 to `script-src` (and report the nonce, if any, so the tag can carry it). */
export function allowShimInCsp(csp: string, shim: string): { csp: string; nonce?: string } {
  const body = shim.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
  const hash = `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
  const next = csp
    .split(";")
    .map((d) => (/^\s*script-src(\s|$)/.test(d) && !d.includes("'unsafe-inline'") ? `${d} ${hash}` : d))
    .join(";");
  return { csp: next, nonce };
}

/** Rewrites code-server HTML so root-relative workbench assets resolve through the console prefix and injects the shim. */
export function rewriteHtml(html: string, prefix: string, shim: string): string {
  const rewritten = html.replace(
    /(["'(])(\/?)(stable-[a-z0-9]+|static|webview|vscode-resource|update|manifest\.json)/g,
    (_m, p1: string, _slash: string, p2: string) => `${p1}${prefix}/${p2}`,
  );
  const head = /<head[^>]*>/i.exec(rewritten);
  if (!head) return shim + rewritten;
  const end = head.index + head[0].length;
  return rewritten.slice(0, end) + shim + rewritten.slice(end);
}

export function editorHttp(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  context: { invocation: PluginInvocation; path: string; query: URLSearchParams; run: Run },
) {
  return handle(request, response, context);
}

async function handle(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  { invocation, path, query, run }: { invocation: PluginInvocation; path: string; query: URLSearchParams; run: Run },
) {
  const match = matchEditorPath(path);
  if (!match) return json(response, 404, "not_found", "No such route");
  const sessionId = match[1]!;
  const rest = match[2] ?? "/";
  const workspaceId = invocation.actor.workspaceId;
  const spaceIds = invocation.actor.spaceFilter.kind === "all" ? [] : [...invocation.actor.spaceFilter.ids];
  const prefix = `/api/plugin-http/decode/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/editor`;

  let session: { runner: string; directory: string } | undefined;
  let proxy: ReturnType<typeof clientProxy>;
  try {
    const found = await run(
      Effect.gen(function* () {
        const repo = yield* DecodeRepository;
        const rt = yield* DecodeRuntime;
        const row = yield* repo.getSession(workspaceId, sessionId);
        return { row, dispatch: rt.clientsFor(invocation).dispatch };
      }),
    );
    if (!found.row) return json(response, 404, "not_found", "Session not found");
    session = found.row;
    proxy = clientProxy(found.dispatch);
  } catch {
    return json(response, 500, "lookup_failed", "Session lookup failed");
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(request.headers))
    if (!HOP_BY_HOP.has(k.toLowerCase()) && v !== undefined) headers[k] = Array.isArray(v) ? v.join(",") : v;
  // Console-only params never reach code-server.
  const forwarded = new URLSearchParams(query);
  forwarded.delete("spaceIds");
  // identity: the plain relay base64-wraps bytes, so a compressed body would only add a decode step.
  headers["accept-encoding"] = "identity";
  const hasBody = !["GET", "HEAD"].includes(request.method ?? "GET");
  let body: Buffer | undefined;
  if (hasBody) {
    const read = await readBody(request);
    if (!read) return json(response, 413, "payload_too_large", "Request body too large");
    body = read;
  }

  // Follow redirects (code-server `/` → `/?folder=…`) so the iframe gets HTML, not a redirect.
  let proxyPath = rest + (forwarded.size ? `?${forwarded}` : "");
  let result: { status: number; headers: Record<string, string>; body: string } | undefined;
  try {
    for (let redirect = 0; redirect < 4; redirect++) {
      const send1 = () =>
        proxy(session.runner, {
          port: EDITOR_PORT,
          method: request.method ?? "GET",
          path: proxyPath,
          headers,
          bodyBase64: body?.toString("base64") ?? "",
        });
      // Idempotent reads get one retry: large workbench bundles occasionally fail on a cold runner link.
      const attempt = await send1().catch(async (e) => {
        if (!["GET", "HEAD"].includes(request.method ?? "GET")) throw e;
        await new Promise((r) => setTimeout(r, 400));
        return send1();
      });
      const loc = attempt.headers["location"];
      if (attempt.status >= 300 && attempt.status < 400 && loc) {
        proxyPath = /^https?:/i.test(loc) ? new URL(loc).pathname + new URL(loc).search : loc;
        if (!proxyPath.startsWith("/")) proxyPath = `/${proxyPath}`;
        continue;
      }
      result = attempt;
      break;
    }
  } catch (e) {
    return json(response, 502, "editor_unreachable", (e as Error).message.slice(0, 200));
  }
  if (!result) return json(response, 502, "editor_unreachable", "Too many redirects");

  // code-server's standalone tarball omits dist/browser entry points of some built-in extensions; serve an inert AMD stub.
  if (result.status === 404 && /\/extensions\/[^/]+\/.*\/browser\/[^/]+\.js$/.test(rest)) {
    return send(response, 200, "define([], function () { return { activate: function () {} }; });\n", { "content-type": "application/javascript" });
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(result.headers)) if (!HOP_BY_HOP.has(k.toLowerCase()) && k.toLowerCase() !== "set-cookie") out[k.toLowerCase()] = v;
  let buf: Buffer = Buffer.from(result.body, "base64");
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      buf = gunzipSync(buf);
    } catch {
      /* leave as-is */
    }
  }
  delete out["content-encoding"];
  // Version-pinned assets are immutable: cache them so the large workbench bundles only cross the runner link once.
  if (result.status === 200 && /\/stable-[a-z0-9]+\//.test(rest) && /\/(static|node_modules)\//.test(rest) && !out["cache-control"])
    out["cache-control"] = "private, max-age=86400";
  if ((out["content-type"] ?? "").startsWith("text/html")) {
    const cfg = { runner: session.runner, workspaceId, spaceIds, prefix, port: EDITOR_PORT };
    let shim = buildShim(cfg);
    // code-server's CSP only allows its own inline scripts: whitelist ours by hash (the shim is deterministic per session).
    const cspKey = out["content-security-policy"] ? "content-security-policy" : undefined;
    if (cspKey) {
      const allowed = allowShimInCsp(out[cspKey]!, shim);
      out[cspKey] = allowed.csp;
      if (allowed.nonce) shim = buildShim(cfg, allowed.nonce);
      // a nonce changes the tag, not the script body, so the hash stays valid either way
    }
    buf = Buffer.from(rewriteHtml(buf.toString("utf8"), prefix, shim), "utf8");
    out["cache-control"] = "no-store";
  }
  out["content-length"] = String(buf.length);
  if (!response.headersSent) response.writeHead(result.status, out);
  response.end(request.method === "HEAD" ? undefined : buf);
}

type Dispatch = ReturnType<typeof import("./clients/dispatch.js").createDispatchClient>;
const clientProxy = (dispatch: Dispatch) => dispatch.proxyHttp.bind(dispatch);
