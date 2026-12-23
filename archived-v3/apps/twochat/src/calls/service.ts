import { createHash, randomUUID } from "node:crypto";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export function callRoomName(workspaceId: string, channelId: string): string {
  return `twochat-${createHash("sha256").update(`${workspaceId}:${channelId}`).digest("hex").slice(0, 40)}`;
}
export interface LiveKitConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
}
export interface CallParticipant {
  userId: string;
  name: string;
  video: boolean;
}
export interface CallSession {
  callId: string;
  channelId: string;
  roomName: string;
  token: string;
  tokenExpiresAt: string;
  participantIdentity: string;
  video: boolean;
  expiresAt: string;
}
export interface LiveKitCallGateway {
  ensureRoom(roomName: string): Promise<void>;
  participantToken(input: { roomName: string; participant: CallParticipant; ttlSeconds: number }): Promise<string>;
  endRoom(roomName: string): Promise<void>;
}
export function createLiveKitCallGateway(config: LiveKitConfig): LiveKitCallGateway {
  const rooms = new RoomServiceClient(liveKitApiUrl(config.url), config.apiKey, config.apiSecret);
  return {
    ensureRoom: (roomName) => rooms.createRoom({ name: roomName, emptyTimeout: 60, departureTimeout: 60 }).then(() => {}),
    participantToken: async ({ roomName, participant, ttlSeconds }) => {
      const token = new AccessToken(config.apiKey, config.apiSecret, { identity: participant.userId, name: participant.name, ttl: ttlSeconds });
      token.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
      return token.toJwt();
    },
    endRoom: (roomName) => rooms.deleteRoom(roomName),
  };
}
interface ActiveCall {
  id: string;
  workspaceId: string;
  channelId: string;
  caller: CallParticipant;
  createdAtMs: number;
  activeAtMs: number | null;
  roomName: string;
  ringing: Set<string>;
  participants: Set<string>;
}
export const CALL_RING_TTL_MS = 45_000;
export const CALL_TOKEN_TTL_SECONDS = 15 * 60;

/** In-process coordination for the first single-node native calling slice. */
export class CallCoordinator {
  private readonly calls = new Map<string, ActiveCall>();
  constructor(
    private readonly livekit: LiveKitCallGateway,
    private readonly now: () => number = Date.now,
  ) {}
  async invite(workspaceId: string, channelId: string, caller: CallParticipant, recipientIds: string[]) {
    if (this.current(workspaceId, channelId)) throw new Error("call_already_active");
    const call: ActiveCall = {
      id: `call_${randomUUID()}`,
      workspaceId,
      channelId,
      caller,
      createdAtMs: this.now(),
      activeAtMs: null,
      roomName: callRoomName(workspaceId, channelId),
      ringing: new Set(recipientIds),
      participants: new Set(),
    };
    await this.livekit.ensureRoom(call.roomName);
    this.calls.set(`${workspaceId}:${channelId}`, call);
    return {
      callId: call.id,
      channelId,
      callerId: caller.userId,
      callerName: caller.name,
      video: caller.video,
      expiresAt: new Date(call.createdAtMs + CALL_RING_TTL_MS).toISOString(),
      recipients: recipientIds,
    };
  }
  async join(workspaceId: string, channelId: string, participant: CallParticipant): Promise<CallSession | null> {
    const call = this.current(workspaceId, channelId);
    if (!call || (!call.ringing.has(participant.userId) && !call.participants.has(participant.userId) && call.caller.userId !== participant.userId))
      return null;
    if (!call.activeAtMs) call.activeAtMs = this.now();
    call.ringing.delete(participant.userId);
    call.participants.add(participant.userId);
    const token = await this.livekit.participantToken({ roomName: call.roomName, participant, ttlSeconds: CALL_TOKEN_TTL_SECONDS });
    return {
      callId: call.id,
      channelId,
      roomName: call.roomName,
      token,
      tokenExpiresAt: new Date(this.now() + CALL_TOKEN_TTL_SECONDS * 1000).toISOString(),
      participantIdentity: participant.userId,
      video: participant.video,
      expiresAt: new Date(call.activeAtMs + 24 * 60 * 60 * 1000).toISOString(),
    };
  }
  status(workspaceId: string, channelId: string, userId: string) {
    const call = this.current(workspaceId, channelId);
    if (!call) return null;
    return {
      callId: call.id,
      channelId,
      callerId: call.caller.userId,
      callerName: call.caller.name,
      video: call.caller.video,
      expiresAt: new Date((call.activeAtMs ?? call.createdAtMs) + (call.activeAtMs ? 24 * 60 * 60 * 1000 : CALL_RING_TTL_MS)).toISOString(),
      state: (call.ringing.has(userId) ? "ringing" : "active") as "ringing" | "active",
    };
  }
  /** Returns cancelled recipients for push cleanup, or null when forbidden. */
  async leave(workspaceId: string, channelId: string, userId: string): Promise<{ recipients: string[]; callId: string } | null> {
    const call = this.current(workspaceId, channelId);
    if (!call) return null;
    if (call.caller.userId !== userId && (call.ringing.has(userId) || call.participants.has(userId))) {
      call.ringing.delete(userId);
      call.participants.delete(userId);
      return { recipients: [], callId: call.id };
    }
    if (call.caller.userId !== userId) throw new Error("not_call_participant");
    this.calls.delete(`${workspaceId}:${channelId}`);
    await this.livekit.endRoom(call.roomName);
    return { recipients: [...call.ringing, ...call.participants].filter((id) => id !== userId), callId: call.id };
  }
  private current(workspaceId: string, channelId: string): ActiveCall | undefined {
    const key = `${workspaceId}:${channelId}`;
    const call = this.calls.get(key);
    if (!call) return undefined;
    const expires = (call.activeAtMs ?? call.createdAtMs) + (call.activeAtMs ? 24 * 60 * 60 * 1000 : CALL_RING_TTL_MS);
    if (expires <= this.now()) {
      this.calls.delete(key);
      void this.livekit.endRoom(call.roomName).catch(() => {});
      return undefined;
    }
    return call;
  }
}
export function liveKitApiUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol === "wss:") parsed.protocol = "https:";
  else if (parsed.protocol === "ws:") parsed.protocol = "http:";
  else throw new Error("LIVEKIT_URL must use wss:// or ws://");
  return parsed.origin;
}
