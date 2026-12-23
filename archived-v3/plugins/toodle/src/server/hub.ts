import { Context, Effect, Layer } from "effect";
import { PluginClient } from "@twodb/plugin-sdk/server";
import type { WebSocket } from "ws";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { memberPayloads } from "./repository.js";
import type { ServerFrame } from "../shared/wire.js";
import type { PostMessageResult } from "./repository.js";

/**
 * Workspace WS hub for Toodle. One socket per browser tab / bot client,
 * grouped by workspace. Server → client frames are the same shapes the RPC API
 * returns so the client has one wire format.
 *
 * Presence: any socket for a user marks them online; typing is ephemeral
 * (server echoes typing frames to the channel, client times them out).
 * Notifications are sent through the control plane (`PluginClient.notify`).
 */

interface SocketEntry {
  ws: WebSocket;
  workspaceId: string;
  userId: string | null;
}

const makeHub = () => {
  const sockets = new Set<SocketEntry>();

  const onlineUsers = (workspaceId: string): Array<{ type: "user" | "bot"; id: string }> => {
    const ids = new Map<string, { type: "user" | "bot"; id: string }>();
    for (const s of sockets) {
      if (s.workspaceId === workspaceId && s.userId) ids.set(s.userId, { type: "user", id: s.userId });
    }
    return [...ids.values()];
  };

  const publish = (workspaceId: string, frame: ServerFrame): void => {
    const data = JSON.stringify(frame);
    for (const s of sockets) {
      if (s.workspaceId !== workspaceId) continue;
      try {
        s.ws.send(data);
      } catch {
        sockets.delete(s);
      }
    }
  };

  const add = (ws: WebSocket, workspaceId: string, userId: string | null): void => {
    const entry: SocketEntry = { ws, workspaceId, userId };
    sockets.add(entry);
    ws.on("close", () => {
      sockets.delete(entry);
      publish(workspaceId, { type: "presence", online: onlineUsers(workspaceId) });
    });
    ws.on("error", () => {
      sockets.delete(entry);
      publish(workspaceId, { type: "presence", online: onlineUsers(workspaceId) });
    });
    publish(workspaceId, { type: "presence", online: onlineUsers(workspaceId) });
  };

  const publishToUsers = (workspaceId: string, userIds: Iterable<string>, frame: ServerFrame): void => {
    const allowed = new Set(userIds);
    const data = JSON.stringify(frame);
    for (const s of sockets) {
      if (s.workspaceId !== workspaceId || !s.userId || !allowed.has(s.userId)) continue;
      try {
        s.ws.send(data);
      } catch {
        sockets.delete(s);
      }
    }
  };

  const channelUserIds = (workspaceId: string, channelId: string) =>
    Effect.map(
      Effect.flatMap(PluginDatabase, (sql) => memberPayloads(sql, workspaceId, channelId)),
      (members) => members.flatMap((member) => (member.type === "user" && member.userId ? [member.userId] : [])),
    );

  /** Fan a frame to every human member's sockets of a channel (channel/DM privacy boundary). */
  const publishToChannel = (workspaceId: string, channelId: string, frame: ServerFrame) =>
    Effect.map(channelUserIds(workspaceId, channelId), (ids) => publishToUsers(workspaceId, ids, frame));

  /**
   * Broadcast a posted message: WS frame to the channel + control-plane
   * notifications for mentioned users / DM recipients (offline users get Web
   * Push from the console).
   */
  const publishPosted = (workspaceId: string, result: PostMessageResult) =>
    Effect.gen(function* () {
      const client = yield* PluginClient;
      yield* publishToChannel(workspaceId, result.message.channelId, { type: "message", channelId: result.message.channelId, message: result.message });
      for (const userId of result.notifyUserIds) {
        yield* Effect.catchAll(
          client.notify({
            userId,
            kind: result.notification.kind,
            title: result.notification.title,
            body: result.notification.body,
            deepLink: `/toodle/channel/${result.message.channelId}?message=${result.message.id}`,
          }),
          () => Effect.void,
        );
        publishToUsers(workspaceId, [userId], { type: "notification", notification: { kind: result.notification.kind, title: result.notification.title } });
      }
    });

  return { add, publish, publishToUsers, publishToChannel, publishPosted, onlineUsers };
};

export type ToodleHub = ReturnType<typeof makeHub>;

export class Hub extends Context.Tag("@toodle/Hub")<Hub, ToodleHub>() {}

export const HubLive = Layer.succeed(Hub, makeHub());
