import type { WebSocket } from "ws";

/**
 * Workspace WS hub: one connection per workspace, session rooms multiplexed
 * over it. Every frame is tagged with sessionId; viewer input (send, ask_user
 * answers, commands) rides the same socket. A session run fans out to every
 * socket in its room.
 */

export type ClientFrame =
  | { type: "join"; sessionId: string }
  | { type: "leave"; sessionId: string }
  | { type: "send"; sessionId: string; text: string }
  | { type: "answer"; sessionId: string; askId: string; answers: Array<string | string[]> }
  | { type: "cancel"; sessionId: string; askId: string }
  | { type: "typing"; sessionId: string }
  | { type: "abort"; sessionId: string };

/** Frames the server pushes to clients, all tagged with sessionId. */
export type ServerFrameBody =
  | { type: "joined"; title: string }
  | {
      type: "state";
      title: string;
      running: boolean;
      queue: Array<{ id: string; content: string }>;
      ask: { askId: string; questions: Array<{ question: string; options?: string[]; allowMultiple?: boolean }> } | null;
      /** A compaction is in flight: the session looks busy even though no run is going. */
      compacting: boolean;
    }
  | { type: "left" }
  | { type: "message"; message: { id: string; role: string; content: string; meta: unknown; createdAt: string } }
  /** Sent to every socket of the workspace (not just the room) when a session's run/ask state changes, so the sidebar can refresh. */
  | { type: "session_activity" }
  | { type: "run_start" }
  | { type: "round_start"; round: number }
  | { type: "thinking_delta"; text: string }
  | { type: "delta"; messageId: string; text: string }
  | { type: "message_done"; messageId: string }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_output"; id: string; stream: "stdout" | "stderr"; data: string }
  | { type: "tool_result"; id: string; name: string; output: string; ok: boolean }
  | { type: "ask_user"; askId: string; questions: Array<{ question: string; options?: string[]; allowMultiple?: boolean }> }
  | { type: "ask_resolved" }
  | { type: "status"; text: string }
  | { type: "plan"; plan: Array<{ description: string; status: string }> | null }
  | { type: "canvas"; canvasId: string }
  | {
      type: "usage";
      usage: {
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        /** prompt size of the latest request = current context fill */ contextTokens?: number;
        calls: number;
        costUsd: number | null;
      };
    }
  | { type: "compaction_done"; summary: string }
  /** Compaction started / ended (manual /compact or the loop's auto-compaction). */
  | { type: "compacting"; compacting: boolean }
  | { type: "new_thread" }
  | { type: "session_renamed"; title: string }
  | { type: "pr"; prs: Array<{ id: string; url: string }> }
  | { type: "error"; message: string }
  | { type: "done"; ok: boolean; message: string };

export type ServerFrame = { sessionId: string } & ServerFrameBody;

interface Room {
  sockets: Set<WebSocket>;
}

export class WorkspaceHub {
  /** workspaceId → sessionId → sockets */
  private rooms = new Map<string, Map<string, Room>>();
  /** workspaceId → every open socket (joined to a room or not) */
  private connections = new Map<string, Set<WebSocket>>();

  attach(workspaceId: string, socket: WebSocket): void {
    let set = this.connections.get(workspaceId);
    if (!set) this.connections.set(workspaceId, (set = new Set()));
    set.add(socket);
  }

  /** Fan a frame out to every socket of a workspace. */
  broadcastWorkspace(workspaceId: string, sessionId: string, frame: ServerFrameBody): void {
    const payload = JSON.stringify({ sessionId, ...frame });
    for (const socket of this.connections.get(workspaceId) ?? []) if (socket.readyState === socket.OPEN) socket.send(payload);
  }

  join(workspaceId: string, sessionId: string, socket: WebSocket): void {
    let ws = this.rooms.get(workspaceId);
    if (!ws) {
      ws = new Map();
      this.rooms.set(workspaceId, ws);
    }
    let room = ws.get(sessionId);
    if (!room) {
      room = { sockets: new Set() };
      ws.set(sessionId, room);
    }
    room.sockets.add(socket);
  }

  leave(workspaceId: string, sessionId: string, socket: WebSocket): void {
    const room = this.rooms.get(workspaceId)?.get(sessionId);
    if (!room) return;
    room.sockets.delete(socket);
    if (room.sockets.size === 0) this.rooms.get(workspaceId)!.delete(sessionId);
  }

  dropSocket(workspaceId: string, socket: WebSocket): void {
    this.connections.get(workspaceId)?.delete(socket);
    const ws = this.rooms.get(workspaceId);
    if (!ws) return;
    for (const [sessionId, room] of ws) {
      room.sockets.delete(socket);
      if (room.sockets.size === 0) ws.delete(sessionId);
    }
  }

  /** Fan a frame out to every socket in a session's room. */
  broadcast(workspaceId: string, sessionId: string, frame: ServerFrameBody): void {
    const room = this.rooms.get(workspaceId)?.get(sessionId);
    if (!room) return;
    const payload = JSON.stringify({ sessionId, ...frame });
    for (const socket of room.sockets) {
      if (socket.readyState === socket.OPEN) socket.send(payload);
    }
  }

  roomSize(workspaceId: string, sessionId: string): number {
    return this.rooms.get(workspaceId)?.get(sessionId)?.sockets.size ?? 0;
  }
}
