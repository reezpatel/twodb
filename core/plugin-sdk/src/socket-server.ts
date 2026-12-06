import * as http from "node:http";
import type * as net from "node:net";
import * as crypto from "node:crypto";
import { AuthHeaders } from "@twodb/plugin-protocol";
import type { Duplex } from "node:stream";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createSocketStorageStreamHandler, isStorageStreamRequest, type SocketStorageStreamHandlers } from "./storage-stream.js";

export async function listenSocket(options: {
  readonly socketPath: string;
  readonly storageStreams?: SocketStorageStreamHandlers;
  readonly handle?: (request: http.IncomingMessage, response: http.ServerResponse) => void;
  readonly dispose?: () => Promise<void>;
  /** Handles explicitly declared WebSocket upgrades on the same private socket. */
  readonly upgrade?: (request: http.IncomingMessage, socket: Duplex, head: Buffer) => void;
  readonly upgradeToken?: string;
}): Promise<{ close(): Promise<void> }> {
  await fsp.mkdir(path.dirname(options.socketPath), { recursive: true, mode: 0o700 });
  await fsp.rm(options.socketPath, { force: true });
  const streams = options.storageStreams ? createSocketStorageStreamHandler(options.storageStreams) : undefined;
  const server = http.createServer((request, response) => {
    if (isStorageStreamRequest(request)) {
      if (!streams || (request.method !== "PUT" && request.method !== "GET")) {
        response.writeHead(404).end();
        return;
      }
      streams.handle(request, response);
      return;
    }
    if (!options.handle) {
      response.writeHead(404).end();
      return;
    }
    options.handle(request, response);
  });
  const upgraded = new Set<Duplex>();
  if (options.upgrade) {
    server.on("upgrade", (request, socket, head) => {
      if (options.upgradeToken && request.headers[AuthHeaders.token] !== options.upgradeToken) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      upgraded.add(socket);
      socket.once("close", () => upgraded.delete(socket));
      options.upgrade!(request, socket, head);
    });
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.socketPath, resolve);
  });
  await fsp.chmod(options.socketPath, 0o600);
  let closing: Promise<void> | undefined;
  return {
    close: () =>
      (closing ??= (async () => {
        streams?.close();
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeIdleConnections();
          // Active RPC requests are abandoned when the process bridge is stopped.
          server.closeAllConnections();
          for (const socket of upgraded) socket.destroy();
        });
        await options.dispose?.();
        await fsp.rm(options.socketPath, { force: true });
      })()),
  };
}

/** Streaming-only listener, useful for scoped hosts and integration tests. */
export function serveSocketStorageStreams(socketPath: string, storageStreams: SocketStorageStreamHandlers) {
  return listenSocket({ socketPath, storageStreams });
}
