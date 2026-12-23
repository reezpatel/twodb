import type * as http from "node:http";
import type { Duplex } from "node:stream";
import { Effect, type ManagedRuntime } from "effect";
import { WebSocketServer } from "ws";
import { AuthHeaders, verifyPluginInvocation } from "@twodb/plugin-protocol";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { PgClient } from "@effect/sql-pg";
import { Hub } from "./hub.js";
import * as repo from "./repository.js";
import { userActor } from "../shared/actors.js";
import type { ClientFrame } from "../shared/wire.js";

export interface ToodleWebsocket {
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

/**
 * Browser chat socket (/ws). The console proxies upgrades to the plugin's
 * private socket after signing the verified invocation — identity arrives as
 * `x-twodb-plugin-invocation` (same contract as dispatch's browser streams).
 * Client sends typing/read frames; server pushes the workspace event stream.
 */
export function createToodleWebsocket(runtime: ManagedRuntime.ManagedRuntime<PgClient.PgClient | Hub, unknown>, invocationKey: string): ToodleWebsocket {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const run = <A>(effect: Effect.Effect<A, unknown, PgClient.PgClient | Hub>) => runtime.runPromise(effect as Effect.Effect<A, unknown, never>);
  const closeSocket = (socket: Duplex, status: number, message: string) => {
    if (!socket.destroyed) {
      socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  };
  return {
    handleUpgrade(request, socket, head) {
      const url = new URL(request.url ?? "/", "http://internal");
      if (url.pathname !== "/ws") return closeSocket(socket, 404, "Not Found");
      wss.handleUpgrade(request, socket, head, (ws) => {
        try {
          const encoded = request.headers[AuthHeaders.invocation];
          if (typeof encoded !== "string") return ws.close(4401, "unauthorized");
          // Staged integration tests rewrite the manifest id; the host signs for that id, so try both.
          const parsed = JSON.parse(encoded) as { targetPluginId?: string | null };
          const targetId = typeof parsed.targetPluginId === "string" ? parsed.targetPluginId : "toodle";
          const invocation = verifyPluginInvocation(parsed, invocationKey, targetId);
          if (Date.parse(invocation.deadline) <= Date.now()) return ws.close(4401, "expired");
          const userId = invocation.actor.userId;
          if (!userId) return ws.close(4401, "session_required");
          const workspaceId = invocation.actor.workspaceId;
          const actor = userActor(userId);
          void connection(ws, workspaceId, userId, actor, run);
        } catch (error) {
          console.error("[toodle] ws auth failed", error instanceof Error ? error.message : String(error));
          ws.close(4401, "unauthorized");
        }
      });
    },
    close: async () => {
      for (const client of wss.clients) client.close(1012, "Toodle restarting");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

type Run = <A>(effect: Effect.Effect<A, unknown, PgClient.PgClient | Hub>) => Promise<A>;

async function connection(ws: import("ws").WebSocket, workspaceId: string, userId: string, actor: ReturnType<typeof userActor>, run: Run) {
  const hub = await run(Hub);
  hub.add(ws, workspaceId, userId);
  ws.send(JSON.stringify({ type: "hello", userId }));
  ws.on("message", (raw: unknown) => {
    let frame: ClientFrame;
    try {
      frame = JSON.parse(String(raw)) as ClientFrame;
    } catch {
      return;
    }
    switch (frame.type) {
      case "ping":
        ws.send(JSON.stringify({ type: "presence", online: hub.onlineUsers(workspaceId) }));
        return;
      case "typing":
        void run(
          Effect.gen(function* () {
            const sql = yield* PluginDatabase;
            const channel = yield* repo.getChannel(sql, workspaceId, frame.channelId);
            if (!channel || !(yield* repo.isMember(sql, frame.channelId, actor))) return;
            const members = yield* repo.memberPayloads(sql, workspaceId, frame.channelId);
            const recipients = members.flatMap((m) => (m.type === "user" && m.userId && m.userId !== userId ? [m.userId] : []));
            hub.publishToUsers(workspaceId, recipients, { type: "typing", channelId: frame.channelId, actor: { type: "user", id: userId, name: userId } });
          }),
        ).catch(() => undefined);
        return;
      case "read": {
        const messageId = frame.messageId ?? null;
        void run(
          Effect.gen(function* () {
            const sql = yield* PluginDatabase;
            if (!(yield* repo.isMember(sql, frame.channelId, actor))) return;
            yield* repo.markRead(sql, workspaceId, frame.channelId, userId, messageId);
            const members = yield* repo.memberPayloads(sql, workspaceId, frame.channelId);
            hub.publishToUsers(
              workspaceId,
              members.flatMap((m) => (m.type === "user" && m.userId ? [m.userId] : [])),
              { type: "read", channelId: frame.channelId, userId, messageId },
            );
          }),
        ).catch(() => undefined);
        return;
      }
    }
  });
}
