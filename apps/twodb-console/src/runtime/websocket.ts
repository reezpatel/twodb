import * as http from "node:http";
import * as net from "node:net";
import type { Duplex } from "node:stream";
import type { PluginManifest } from "@twodb/plugin-protocol";
import type { PluginProcesses } from "./processes.js";

export const CONSOLE_PLUGIN_WS_PREFIX = "/api/plugin-ws/";
export const LEGACY_DISPATCH_RUNNER_WS = "/apps/dispatch/api/runner-ws";

interface ProxyTarget {
  pluginId: string;
  path: string;
  socketPath: string;
  token: string;
  public: boolean;
}

export function matchesPluginPath(paths: readonly string[], path: string): boolean {
  return paths.some((candidate) => {
    const normalized = candidate.startsWith("/") ? candidate : `/${candidate}`;
    if (normalized.endsWith("/*")) return path === normalized.slice(0, -2) || path.startsWith(normalized.slice(0, -1));
    const expected = normalized.split("/");
    const actual = path.split("/");
    return expected.length === actual.length && expected.every((part, index) => part === "*" || part === actual[index]);
  });
}

/** Resolve only manifest-declared paths. Public paths still authenticate inside the plugin. */
export async function resolvePluginWebsocket(pathname: string, processes: PluginProcesses): Promise<ProxyTarget | null> {
  let pluginId: string;
  let path: string;
  if (pathname.startsWith(CONSOLE_PLUGIN_WS_PREFIX)) {
    const rest = pathname.slice(CONSOLE_PLUGIN_WS_PREFIX.length);
    const slash = rest.indexOf("/");
    if (slash < 1) return null;
    pluginId = decodeURIComponent(rest.slice(0, slash));
    path = rest.slice(slash);
  } else if (pathname === LEGACY_DISPATCH_RUNNER_WS) {
    pluginId = "dispatch";
    path = "/runner-ws";
  } else return null;
  const running = processes.get(pluginId);
  if (!running) return null;
  const manifest = running.manifest as PluginManifest;
  const publicPath = matchesPluginPath(manifest.protocol.publicWebsocketPaths ?? [], path);
  if (!publicPath && !matchesPluginPath(manifest.protocol.websocketPaths ?? [], path)) return null;
  return { pluginId, path, socketPath: running.socketPath, token: running.token, public: publicPath };
}

/**
 * Byte-for-byte WebSocket proxy to the active plugin generation. User identity is
 * forwarded only as signed, short-lived plugin invocation context; runner credentials
 * stay in the original query string and are never logged or interpreted by the host.
 */
export function connectPluginWebsocket(options: { req: http.IncomingMessage; socket: Duplex; head: Buffer; target: ProxyTarget; invocation?: string }): void {
  const { req, socket, head, target } = options;
  const url = new URL(req.url ?? "/", "http://internal");
  const out = net.connect(target.socketPath);
  let settled = false;
  const fail = (status = "502 Bad Gateway") => {
    if (!socket.destroyed) {
      if (!settled) socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
    out.destroy();
  };
  const timeout = setTimeout(() => fail("504 Gateway Timeout"), 15_000);
  out.once("connect", () => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (["host", "cookie", "authorization", "x-twodb-plugin-invocation"].includes(key.toLowerCase())) continue;
      if (typeof value === "string") headers[key] = value;
      else if (Array.isArray(value)) headers[key] = value.join(",");
    }
    headers.host = "localhost";
    headers["x-twodb-plugin-token"] = target.token;
    if (options.invocation) headers["x-twodb-plugin-invocation"] = options.invocation;
    out.write(
      `GET ${target.path}${url.search} HTTP/1.1\r\n${Object.entries(headers)
        .map(([key, value]) => `${key}: ${value}\r\n`)
        .join("")}\r\n`,
    );
    if (head.length) out.write(head);
  });
  let buffer = Buffer.alloc(0);
  out.on("data", (chunk) => {
    if (settled) return;
    buffer = Buffer.concat([buffer, chunk]);
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) {
      if (buffer.length > 64 * 1024) fail();
      return;
    }
    const responseHead = buffer.subarray(0, end).toString("latin1");
    if (!/^HTTP\/1\.1 101 /.test(responseHead)) {
      clearTimeout(timeout);
      settled = true;
      socket.write(buffer.subarray(0, end + 4));
      const remainder = buffer.subarray(end + 4);
      if (remainder.length) socket.write(remainder);
      socket.end();
      out.destroy();
      return;
    }
    clearTimeout(timeout);
    settled = true;
    socket.write(buffer.subarray(0, end + 4));
    const remainder = buffer.subarray(end + 4);
    if (remainder.length) socket.write(remainder);
    socket.pipe(out);
    out.pipe(socket);
  });
  out.on("error", () => fail());
  socket.on("error", () => out.destroy());
  socket.on("close", () => {
    clearTimeout(timeout);
    out.destroy();
  });
}
