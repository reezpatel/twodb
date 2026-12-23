import type * as http from "node:http";
import type { Duplex } from "node:stream";
import type { ManagedRuntime } from "effect";
import { WebSocketServer, type WebSocket } from "ws";
import { AuthHeaders, verifyPluginInvocation, type PluginInvocation } from "@twodb/plugin-protocol";
import { DecodeRepository } from "./repository.js";
import { DecodeRuntime, type DecodeRuntimeService } from "./runtime/services.js";
import { resolveAsk, cancelAsk } from "./runtime/agent-loop.js";
import type { ClientFrame } from "./runtime/hub.js";

export interface DecodeWebsocket {
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

/** Verifies the host-signed invocation on the upgrade request (same as dispatch's browserConnection). */
export function authenticateInvocation(request: http.IncomingMessage, invocationKey: string, pluginId: string): PluginInvocation | null {
  try {
    const encoded = request.headers[AuthHeaders.invocation];
    if (typeof encoded !== "string") return null;
    // The console encodes the header as base64url JSON for HTTP and as plain JSON for WebSocket upgrades — accept both.
    const text = encoded.trim().startsWith("{") ? encoded : Buffer.from(encoded, "base64url").toString("utf8");
    const invocation = verifyPluginInvocation(JSON.parse(text), invocationKey, pluginId);
    return Date.parse(invocation.deadline) > Date.now() ? invocation : null;
  } catch {
    return null;
  }
}

/**
 * Workspace WebSocket (`/ws`): one socket per browser tab, session rooms multiplexed over it. Frames are identical to the
 * legacy `ws/workspace-ws.ts`: client `join/leave/send/answer/cancel/typing` (+ `abort`), server frames tagged with sessionId.
 * Run/queue/ask state lives in the SessionRunner; a joining socket is caught up with a `state` frame.
 *
 * The terminal (`/sessions/*\/term`) and code-server WS are NOT served here — see README-B.md (the UI opens dispatch's
 * `/runners/<runner>/term` / `proxy-ws` directly through the console).
 */
export function createDecodeWebsocket(
  runtime: ManagedRuntime.ManagedRuntime<DecodeRepository | DecodeRuntime, unknown>,
  invocationKey: string,
  pluginId = "decode",
): DecodeWebsocket {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const reject = (socket: Duplex, status: number, message: string) => {
    if (!socket.destroyed) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  };
  return {
    handleUpgrade(request, socket, head) {
      const path = new URL(request.url ?? "/", "http://internal").pathname;
      if (path !== "/ws") return reject(socket, 404, "Not Found");
      wss.handleUpgrade(request, socket, head, (ws) => {
        void workspaceConnection(ws, request, runtime, invocationKey, pluginId).catch(() => ws.close(1011, "connection failed"));
      });
    },
    close: async () => {
      for (const client of wss.clients) client.close(1012, "Decode restarting");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

async function workspaceConnection(
  socket: WebSocket,
  request: http.IncomingMessage,
  runtime: ManagedRuntime.ManagedRuntime<DecodeRepository | DecodeRuntime, unknown>,
  invocationKey: string,
  pluginId: string,
) {
  const invocation = authenticateInvocation(request, invocationKey, pluginId);
  if (!invocation) return socket.close(4401, "unauthorized");
  const workspaceId = invocation.actor.workspaceId;
  // The client may send `join` right after the handshake: buffer frames until the runtime service resolves.
  const early: unknown[] = [];
  const buffer = (raw: unknown) => early.push(raw);
  socket.on("message", buffer);
  const rt: DecodeRuntimeService = await runtime.runPromise(DecodeRuntime);
  const repo = rt.prepo;
  const sendFrame = (frame: Record<string, unknown>) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(frame));

  const onMessage = (raw: unknown) => {
    let frame: ClientFrame;
    try {
      frame = JSON.parse(String(raw)) as ClientFrame;
    } catch {
      return;
    }
    void (async () => {
      switch (frame.type) {
        case "join": {
          const session = await repo.getSession(workspaceId, frame.sessionId);
          if (!session) return sendFrame({ sessionId: frame.sessionId, type: "error", message: "unknown session" });
          rt.hub.join(workspaceId, frame.sessionId, socket);
          // Catch the (re)joining client up: open ask_user question, queued messages, whether a run is in flight
          // (incl. a subagent run — snapshot() also consults the live-loop registry).
          sendFrame({ sessionId: frame.sessionId, type: "state", title: session.title, ...rt.runner.snapshot(frame.sessionId) });
          return;
        }
        case "leave":
          rt.hub.leave(workspaceId, frame.sessionId, socket);
          return;
        case "send": {
          const session = await repo.getSession(workspaceId, frame.sessionId);
          if (!session) return;
          await rt.runner.enqueue(workspaceId, frame.sessionId, frame.text);
          return;
        }
        case "answer":
          if (resolveAsk(frame.sessionId, frame.askId, frame.answers)) rt.hub.broadcast(workspaceId, frame.sessionId, { type: "ask_resolved" });
          return;
        case "cancel":
          if (cancelAsk(frame.sessionId, frame.askId)) rt.hub.broadcast(workspaceId, frame.sessionId, { type: "ask_resolved" });
          return;
        case "abort": {
          // Only sessions of this workspace may be stopped.
          const session = await repo.getSession(workspaceId, frame.sessionId);
          if (session) rt.runner.abort(workspaceId, frame.sessionId);
          return;
        }
        case "typing":
          return;
      }
    })().catch((err) => sendFrame({ sessionId: (frame as { sessionId?: string }).sessionId, type: "error", message: (err as Error).message }));
  };
  socket.off("message", buffer);
  socket.on("message", onMessage);
  for (const raw of early.splice(0)) onMessage(raw);

  rt.hub.attach(workspaceId, socket);
  const drop = () => rt.hub.dropSocket(workspaceId, socket);
  socket.on("close", drop);
  socket.on("error", drop);
}
