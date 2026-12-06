import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * Thin typed client over Toodle's RPCs, executed by the console host
 * (`context.call`) — never fetch/cookies. Wire shapes mirror
 * src/shared/wire.ts (one wire format everywhere).
 */

export interface MessageBlock {
  type: string;
  [key: string]: unknown;
}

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

/**
 * Control-plane notification projection for the panel: mentions and DMs land
 * in the shared inbox; channelId is derived from the deep link.
 */
export interface Notification {
  id: string;
  kind: "mention" | "dm" | "channel" | "bot-post" | "system";
  title: string;
  body: string;
  channelId: string | null;
  readAt: string | null;
  createdAt: string;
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

export interface Space {
  id: string;
  name: string;
}

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export class ToodleClient {
  constructor(readonly host: ConsolePluginContext) {}

  private async call<T>(method: string, payload?: unknown): Promise<T> {
    return await this.host.call<T>(method, payload);
  }

  overview = () => this.call<{ lists: ConversationList[]; channels: Channel[]; defaultListId: string }>("overview.get");

  listChannels = (listId?: string) => this.call<Channel[]>("channels.list", { listId });

  createChannel = (input: { name: string; topic?: string; listId?: string; botIds?: string[] }) => this.call<Channel>("channels.create", input);

  getChannel = (id: string) => this.call<Channel>("channels.get", { id });

  updateChannel = (id: string, patch: { name?: string; topic?: string | null; archived?: boolean }) => this.call<Channel>("channels.update", { id, ...patch });

  deleteChannel = (id: string) => this.call<{ ok: boolean }>("channels.delete", { id });

  joinChannel = (id: string) => this.call<{ ok: boolean }>("channels.join", { id });

  openDm = (input: { listId?: string; userIds?: string[]; botIds?: string[] }) => this.call<Channel>("dms.create", input);

  listMessages = (channelId: string, before?: string | null) =>
    this.call<{ messages: Message[]; next: string | null }>("messages.list", { channelId, before: before ?? null });

  postMessage = (channelId: string, input: { text?: string; blocks?: MessageBlock[]; replyToId?: string }) =>
    this.call<Message>("messages.post", { channelId, ...input });

  editMessage = (id: string, input: { text?: string; blocks?: MessageBlock[] }) => this.call<Message>("messages.edit", { id, ...input });

  deleteMessage = (id: string) => this.call<{ ok: boolean }>("messages.delete", { id });

  toggleReaction = (id: string, emoji: string) => this.call<{ reactions: ReactionSummary[] }>("messages.react", { id, emoji });

  invokeAction = (messageId: string, actionId: string, value?: string) =>
    this.call<{ id: string; actionId: string; createdAt: string }>("messages.action", { id: messageId, actionId, value });

  togglePin = (id: string) => this.call<{ pinned: boolean }>("messages.pin", { id });

  toggleSaved = (id: string) => this.call<{ saved: boolean }>("messages.save", { id });

  listPins = (channelId: string) => this.call<Message[]>("pins.list", { id: channelId });

  listSaved = () => this.call<Message[]>("saved.list");

  getDraft = (channelId: string) => this.call<{ text: string }>("drafts.get", { channelId });

  saveDraft = (channelId: string, text: string) => this.call<{ ok: boolean }>("drafts.save", { channelId, text });

  markRead = (channelId: string, messageId: string | null) => this.call<{ ok: boolean }>("messages.read", { id: channelId, messageId });

  uploadAssets = async (channelId: string, files: File[]): Promise<Asset[]> => {
    const assets: Asset[] = [];
    for (const file of files) {
      const buffer = await file.arrayBuffer();
      const dataBase64 = btoa(new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), ""));
      const asset = await this.call<Asset>("assets.upload", {
        channelId,
        filename: file.name,
        contentType: file.type || "application/octet-stream",
        dataBase64,
      });
      assets.push(asset);
    }
    return assets;
  };

  /** Fetch an attachment blob and hand back an object URL (member-gated server-side). */
  assetUrl = async (assetId: string): Promise<string> => {
    const blob = await this.call<{ filename: string; contentType: string; dataBase64: string }>("assets.get", { id: assetId });
    const bytes = Uint8Array.from(atob(blob.dataBase64), (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: blob.contentType }));
  };

  listBots = () => this.call<Bot[]>("bots.list");

  listLists = () => this.call<ConversationList[]>("lists.list");

  createList = (input: { name: string; spaceId?: string | null }) => this.call<ConversationList>("lists.create", input);

  updateList = (id: string, patch: { name?: string; spaceId?: string | null; position?: number }) =>
    this.call<{ ok: boolean }>("lists.update", { id, ...patch });

  deleteList = (id: string) => this.call<{ ok: boolean }>("lists.delete", { id });

  listListConversations = (listId: string) => this.call<Channel[]>("lists.conversations", { id: listId });

  createListConversation = (
    listId: string,
    input: {
      name: string;
      kind?: "channel" | "dm";
      topic?: string;
      isReadOnly?: boolean;
      sourceProvider?: string;
      sourceExternalId?: string;
      sourceUrl?: string;
      avatarUrl?: string;
    },
  ) => this.call<Channel>("lists.createConversation", { listId, ...input });

  importConversationMessages = (
    conversationId: string,
    messages: Array<{ externalId: string; senderName: string; senderAvatarUrl?: string; text: string; sourceUrl?: string; sentAt: string }>,
  ) => this.call<{ inserted: number; duplicate: number }>("conversations.import", { conversationId, messages });
}

/**
 * Notifications: the control-plane inbox is only reachable over HTTP from the
 * console shell, so the panel lists plugin-scoped notifications that arrive
 * over WS. Mark-read endpoints are host-owned; we keep the UI contract and
 * simply clear the local list (badge state lives client-side).
 */
export const notificationsApi = {
  listNotifications: async () => ({ notifications: [] as Notification[], unread: 0 }),
  markNotificationRead: async (_id: string) => ({ ok: true }),
  markAllNotificationsRead: async () => ({ ok: true }),
};

/**
 * `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the
 * console origin), same as the other plugins. Falls back to the context's
 * selected Space ids if the endpoint is unavailable.
 */
export const controlPlaneClient = {
  listSpaces: async (host: ConsolePluginContext): Promise<{ spaces: Space[] }> => {
    try {
      const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(host.workspaceId)}`, { credentials: "include" });
      if (response.ok) {
        const body = (await response.json()) as { spaces?: Array<{ id: string; name: string }> };
        if (body.spaces) return { spaces: body.spaces };
      }
    } catch {
      /* fall back to the context's ids */
    }
    return { spaces: host.spaceIds.map((id) => ({ id, name: id })) };
  },
};

/** Direct message channels show the other members' names, not the raw dm_key. */
export function dmTitle(channel: Channel, myUserId: string | null): string {
  if (channel.kind !== "dm") return channel.name;
  const others = channel.members.filter((m) => !(m.type === "user" && m.userId === myUserId));
  return others.map((m) => m.name).join(", ") || "just you";
}
