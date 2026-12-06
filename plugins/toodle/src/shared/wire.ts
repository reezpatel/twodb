/**
 * Server → client realtime frames (WebSocket) + wire payload interfaces.
 * One wire shape everywhere: RPCs return these and WS frames carry them.
 * (Ported from apps/twochat's db/repository payloads + ws/hub frames.)
 */

import type { MessageBlock } from "./blocks.js";

export interface Member {
  id: string;
  type: "user" | "bot";
  userId: string | null;
  botId: string | null;
  name: string;
  avatarEmoji: string | null;
  role: "member" | "admin";
}

export interface Channel {
  id: string;
  listId: string | null;
  kind: "channel" | "dm";
  name: string;
  topic: string | null;
  isReadOnly: boolean;
  sourceProvider: string | null;
  sourceExternalId: string | null;
  sourceUrl: string | null;
  avatarUrl: string | null;
  dmKey: string | null;
  position: number;
  createdBy: string | null;
  createdByType: "user" | "bot";
  lastMessageAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  memberCount: number;
  members: Member[];
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface Message {
  id: string;
  channelId: string;
  authorType: "user" | "bot";
  userId: string | null;
  botId: string | null;
  authorName: string;
  authorEmoji: string | null;
  authorAvatarUrl: string | null;
  externalId: string | null;
  sourceUrl: string | null;
  text: string;
  blocks: MessageBlock[] | null;
  replyToId: string | null;
  replyTo: { id: string; authorName: string; snippet: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  reactions: ReactionSummary[];
  pinned: boolean;
  saved: boolean;
}

export interface Bot {
  id: string;
  name: string;
  kind: string;
  avatarEmoji: string | null;
  description: string | null;
  createdAt: string;
}

export interface Asset {
  id: string;
  channelId: string | null;
  filename: string;
  contentType: string | null;
  size: number;
  createdAt: string;
}

export interface MessageAction {
  id: string;
  messageId: string;
  channelId: string;
  botId: string;
  actionId: string;
  value: string | null;
  userId: string;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface ConversationList {
  id: string;
  spaceId: string | null;
  name: string;
  position: number;
  isDefault: boolean;
  conversationCount: number;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export type ServerFrame =
  | { type: "hello"; userId: string | null }
  | { type: "message"; channelId: string; message: Message }
  | { type: "message_edited"; channelId: string; message: Message }
  | { type: "message_deleted"; channelId: string; messageId: string }
  | { type: "reaction"; channelId: string; messageId: string; reactions: ReactionSummary[] }
  | { type: "pin"; channelId: string; messageId: string; pinned: boolean }
  | { type: "typing"; channelId: string; actor: { type: "user" | "bot"; id: string; name: string } }
  | { type: "presence"; online: Array<{ type: "user" | "bot"; id: string }> }
  | { type: "read"; channelId: string; userId: string; messageId: string | null }
  | { type: "channel_created"; channel: Channel }
  | { type: "channel_updated"; channel: Channel }
  | { type: "channel_deleted"; id: string }
  | { type: "rolled_back"; channelId: string; messageIds: string[] }
  | { type: "notification"; notification: unknown };

export type ClientFrame = { type: "typing"; channelId: string } | { type: "read"; channelId: string; messageId: string | null } | { type: "ping" };
