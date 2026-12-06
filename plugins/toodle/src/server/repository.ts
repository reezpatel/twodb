import { Effect } from "effect";
import { joinFragments, inList, type SqlClient } from "./fragment.js";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import type { MessageBlock } from "../shared/blocks.js";
import { actorKey, type Actor } from "../shared/actors.js";
import type { Asset, Bot, Channel, ConversationList, Member, Message, MessageAction, ReactionSummary } from "../shared/wire.js";

/**
 * Data access for Toodle. All reads/writes go through here so RPC handlers and
 * the WS hub hydrate events with the same payloads the RPC API returns
 * (one wire shape everywhere). @effect/sql over the plugin Postgres role.
 *
 * Row types are plain interfaces — snake_case columns.
 */

type Sql = SqlClient;

// --- rows -------------------------------------------------------------------

export interface ChannelRow {
  id: string;
  workspace_id: string;
  list_id: string | null;
  kind: "channel" | "dm";
  name: string;
  topic: string | null;
  is_read_only: boolean;
  source_provider: string | null;
  source_external_id: string | null;
  source_url: string | null;
  avatar_url: string | null;
  dm_key: string | null;
  created_by: string | null;
  created_by_type: "user" | "bot";
  position: number;
  last_message_at: string | Date | null;
  archived_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface ChannelMemberRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  member_type: "user" | "bot";
  user_id: string | null;
  bot_id: string | null;
  role: "member" | "admin";
  joined_at: string | Date;
}

export interface MessageRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  author_type: "user" | "bot";
  user_id: string | null;
  bot_id: string | null;
  author_name: string | null;
  author_avatar_url: string | null;
  external_id: string | null;
  source_url: string | null;
  text: string;
  blocks: unknown;
  reply_to_id: string | null;
  collab: unknown;
  rolled_back_at: string | Date | null;
  edited_at: string | Date | null;
  deleted_at: string | Date | null;
  created_at: string | Date;
}

export interface BotRow {
  id: string;
  workspace_id: string;
  name: string;
  kind: string;
  api_key_id: string | null;
  avatar_emoji: string | null;
  description: string | null;
  /** Runtime bots (migration 0002): an agent owned by another plugin (e.g. decode) that Toodle delivers messages to. */
  runtime_plugin?: string | null;
  runtime_ref?: string | null;
  runtime_enabled?: boolean;
  created_at: string | Date;
}

export interface ConversationListRow {
  id: string;
  workspace_id: string;
  space_id: string | null;
  name: string;
  position: number;
  is_default: boolean;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface AssetRow {
  id: string;
  workspace_id: string;
  channel_id: string | null;
  uploader_actor_id: string;
  filename: string;
  content_type: string | null;
  size: number;
  storage_key: string;
  created_at: string | Date;
}

export interface MessageActionRow {
  id: string;
  workspace_id: string;
  message_id: string;
  channel_id: string;
  bot_id: string;
  action_id: string;
  value: string | null;
  user_id: string;
  acknowledged_at: string | Date | null;
  created_at: string | Date;
}

export interface DraftRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  user_id: string;
  text: string;
  updated_at: string | Date;
}

export interface ReadStateRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  user_id: string;
  last_read_message_id: string | null;
  updated_at: string | Date;
}

export interface ReactionRow {
  id: string;
  workspace_id: string;
  message_id: string;
  actor_id: string;
  emoji: string;
  created_at: string | Date;
}

export interface PinRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  message_id: string;
  pinned_by: string;
  created_at: string | Date;
}

export interface SavedRow {
  id: string;
  workspace_id: string;
  message_id: string;
  user_id: string;
  created_at: string | Date;
}

// --- helpers -----------------------------------------------------------------

const iso = (value: string | Date | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  return new Date(value).toISOString();
};
const isoReq = (value: string | Date): string => new Date(value).toISOString();
const nowIso = () => new Date().toISOString();

/** Display-name fallback for human users (the console overlays real names client-side). */
const userNameCache = new Map<string, string>();
export const rememberUserNames = (entries: Array<[string, string]>) => {
  for (const [id, name] of entries) if (id && name) userNameCache.set(id, name);
};
const userDisplayNameMap = (userIds: string[]): Map<string, string> => {
  const out = new Map<string, string>();
  for (const id of userIds) {
    const cached = userNameCache.get(id);
    if (cached) out.set(id, cached);
  }
  return out;
};

const parseJson = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  return raw;
};

// --- repository --------------------------------------------------------------

const botMap = (sql: Sql, workspaceId: string) =>
  Effect.map(sql<BotRow>`select * from bot where workspace_id = ${workspaceId}`, (rows) => new Map(rows.map((b) => [b.id, b])));

export const getChannel = (sql: Sql, workspaceId: string, id: string) =>
  sql<ChannelRow>`select * from channel where workspace_id = ${workspaceId} and id = ${id}`.pipe(Effect.map((rows) => rows[0]));

export const getConversationList = (sql: Sql, workspaceId: string, id: string) =>
  sql<ConversationListRow>`select * from conversation_list where workspace_id = ${workspaceId} and id = ${id}`.pipe(Effect.map((rows) => rows[0]));

export const getMessage = (sql: Sql, workspaceId: string, id: string) =>
  sql<MessageRow>`select * from message where workspace_id = ${workspaceId} and id = ${id}`.pipe(Effect.map((rows) => rows[0]));

export const isMember = (sql: Sql, channelId: string, actor: Actor) =>
  sql<{ id: string }>`select id from channel_member where channel_id = ${channelId} and ${
    actor.type === "user" ? sql`user_id = ${actor.id}` : sql`bot_id = ${actor.id}`
  }`.pipe(Effect.map((rows) => rows.length > 0));

export const memberPayloads = (sql: Sql, workspaceId: string, channelId: string) =>
  Effect.gen(function* () {
    const rows = yield* sql<ChannelMemberRow>`select * from channel_member where channel_id = ${channelId}`;
    const bots = yield* botMap(sql, workspaceId);
    const userNames = userDisplayNameMap(rows.filter((r) => r.member_type === "user" && r.user_id).map((r) => r.user_id!));
    return rows.map((m) => {
      const bot = m.member_type === "bot" ? bots.get(m.bot_id ?? "") : undefined;
      return {
        id: m.id,
        type: m.member_type,
        userId: m.user_id,
        botId: m.bot_id,
        name: m.member_type === "bot" ? (bot?.name ?? "bot") : (userNames.get(m.user_id ?? "") ?? m.user_id ?? "user"),
        avatarEmoji: bot?.avatar_emoji ?? null,
        role: m.role,
      };
    });
  });

const unreadCount = (sql: Sql, channelId: string, userId: string) =>
  Effect.gen(function* () {
    const stateRows = yield* sql<ReadStateRow>`select * from read_state where channel_id = ${channelId} and user_id = ${userId}`;
    const state = stateRows[0];
    let markerAt: Date | null = null;
    if (state?.last_read_message_id) {
      const marker = yield* sql<{ created_at: string | Date }>`select created_at from message where id = ${state.last_read_message_id}`;
      if (marker[0]) markerAt = new Date(marker[0].created_at);
    }
    const rows = yield* sql<{ count: number }>`
      select count(*)::int as count from message
      where channel_id = ${channelId} and deleted_at is null
        and (author_type <> 'user' or user_id <> ${userId})
        ${markerAt ? sql`and created_at > ${markerAt.toISOString()}` : sql``}`;
    return Number(rows[0]?.count ?? 0);
  });

export const hydrateChannel = (sql: Sql, workspaceId: string, row: ChannelRow, userId: string) =>
  Effect.gen(function* () {
    const members = yield* memberPayloads(sql, workspaceId, row.id);
    const unread = yield* unreadCount(sql, row.id, userId);
    return {
      id: row.id,
      listId: row.list_id,
      kind: row.kind,
      name: row.name,
      topic: row.topic,
      isReadOnly: row.is_read_only,
      sourceProvider: row.source_provider,
      sourceExternalId: row.source_external_id,
      sourceUrl: row.source_url,
      avatarUrl: row.avatar_url,
      dmKey: row.dm_key,
      position: row.position,
      createdBy: row.created_by,
      createdByType: row.created_by_type,
      lastMessageAt: iso(row.last_message_at),
      archivedAt: iso(row.archived_at),
      createdAt: isoReq(row.created_at),
      updatedAt: isoReq(row.updated_at),
      unreadCount: unread,
      memberCount: members.length,
      members,
    };
  });

export const listChannels = (sql: Sql, workspaceId: string, userId: string, listId?: string | null) =>
  Effect.gen(function* () {
    const channels = yield* sql<ChannelRow>`
      select * from channel where workspace_id = ${workspaceId} and archived_at is null
      ${listId ? sql`and list_id = ${listId}` : sql``}
      order by position asc, created_at asc`;
    // Group channels are discoverable; DMs are strictly private and only listed for their members.
    const memberships = yield* sql<{ channel_id: string }>`
      select channel_id from channel_member
      where workspace_id = ${workspaceId} and member_type = 'user' and user_id = ${userId}`;
    const dmIds = new Set(memberships.map((m) => m.channel_id));
    const visible = channels.filter((ch) => ch.kind === "channel" || dmIds.has(ch.id));
    return yield* Effect.all(
      visible.map((ch) => hydrateChannel(sql, workspaceId, ch, userId)),
      { concurrency: "unbounded" },
    );
  });

// -- conversation lists --------------------------------------------------------

export const ensureDefaultList = (sql: Sql, workspaceId: string, createdBy: string | null) =>
  Effect.gen(function* () {
    const existing = yield* sql<ConversationListRow>`select * from conversation_list where workspace_id = ${workspaceId} and is_default = true limit 1`;
    let list = existing[0];
    if (!list) {
      const id = ulid();
      yield* sql`insert into conversation_list (id, workspace_id, space_id, name, position, is_default, created_by)
        values (${id}, ${workspaceId}, ${null}, ${"Messages"}, ${0}, ${true}, ${createdBy})`;
      const rows = yield* sql<ConversationListRow>`select * from conversation_list where id = ${id}`;
      list = rows[0]!;
    }
    // Adopt conversations created before list groups existed.
    yield* sql`update channel set list_id = ${list.id} where workspace_id = ${workspaceId} and list_id is null`;
    return list;
  });

export const listConversationLists = (sql: Sql, workspaceId: string, spaceIds: string[], userId: string) =>
  Effect.gen(function* () {
    yield* ensureDefaultList(sql, workspaceId, userId);
    const rows = yield* sql<ConversationListRow>`
      select * from conversation_list where workspace_id = ${workspaceId}
      order by position asc, created_at asc`;
    const visible = rows.filter((row) => row.space_id === null || spaceIds.length === 0 || spaceIds.includes(row.space_id));
    return yield* Effect.all(
      visible.map((row) =>
        Effect.map(listChannels(sql, workspaceId, userId, row.id), (channels) => ({
          id: row.id,
          spaceId: row.space_id,
          name: row.name,
          position: row.position,
          isDefault: row.is_default,
          conversationCount: channels.length,
          unreadCount: channels.reduce((sum, channel) => sum + channel.unreadCount, 0),
          createdAt: isoReq(row.created_at),
          updatedAt: isoReq(row.updated_at),
        })),
      ),
    );
  });

export const createConversationList = (sql: Sql, input: { workspaceId: string; spaceId?: string | null; name: string; createdBy: string }) =>
  Effect.gen(function* () {
    const id = ulid();
    const max = yield* sql<{ position: number | null }>`
      select max(position)::int as position from conversation_list where workspace_id = ${input.workspaceId}`;
    const position = Number(max[0]?.position ?? 0) + 1;
    const ts = nowIso();
    yield* sql`insert into conversation_list (id, workspace_id, space_id, name, position, is_default, created_by)
      values (${id}, ${input.workspaceId}, ${input.spaceId ?? null}, ${input.name}, ${position}, ${false}, ${input.createdBy})`;
    return {
      id,
      spaceId: input.spaceId ?? null,
      name: input.name,
      position,
      isDefault: false,
      conversationCount: 0,
      unreadCount: 0,
      createdAt: ts,
      updatedAt: ts,
    };
  });

export const updateConversationList = (sql: Sql, workspaceId: string, id: string, patch: { name?: string; spaceId?: string | null; position?: number }) =>
  Effect.gen(function* () {
    const fragments = [sql`updated_at = now()`];
    if (patch.name !== undefined) fragments.push(sql`name = ${patch.name}`);
    if (patch.spaceId !== undefined) fragments.push(sql`space_id = ${patch.spaceId}`);
    if (patch.position !== undefined) fragments.push(sql`position = ${patch.position}`);
    const setClause = joinFragments(fragments, ", ");
    yield* sql`update conversation_list set ${setClause} where workspace_id = ${workspaceId} and id = ${id}`;
  });

export const deleteConversationList = (sql: Sql, workspaceId: string, id: string) =>
  Effect.gen(function* () {
    const list = yield* getConversationList(sql, workspaceId, id);
    if (!list) return "not_found" as const;
    if (list.is_default) return "default" as const;
    const conversation = yield* sql<{ id: string }>`select id from channel where list_id = ${id} limit 1`;
    if (conversation[0]) return "not_empty" as const;
    yield* sql`delete from conversation_list where id = ${id}`;
    return "deleted" as const;
  });

// -- channels ------------------------------------------------------------------

export interface CreateChannelInput {
  workspaceId: string;
  listId?: string | null;
  kind: "channel" | "dm";
  name: string;
  topic?: string | null;
  dmKey?: string | null;
  isReadOnly?: boolean;
  sourceProvider?: string | null;
  sourceExternalId?: string | null;
  sourceUrl?: string | null;
  avatarUrl?: string | null;
  creator: Actor;
  members: Actor[];
}

export const createChannel = (sql: Sql, input: CreateChannelInput) =>
  Effect.gen(function* () {
    const id = ulid();
    const ts = nowIso();
    yield* sql`insert into channel (
      id, workspace_id, list_id, kind, name, topic, is_read_only,
      source_provider, source_external_id, source_url, avatar_url, dm_key,
      created_by, created_by_type, position
    ) values (
      ${id}, ${input.workspaceId}, ${input.listId ?? null}, ${input.kind}, ${input.name}, ${input.topic ?? null},
      ${input.isReadOnly ?? false}, ${input.sourceProvider ?? null}, ${input.sourceExternalId ?? null},
      ${input.sourceUrl ?? null}, ${input.avatarUrl ?? null}, ${input.dmKey ?? null},
      ${input.creator.id}, ${input.creator.type}, ${0}
    )`;
    const all = new Map<string, Actor>();
    all.set(actorKey(input.creator), input.creator);
    for (const m of input.members) all.set(actorKey(m), m);
    for (const actor of all.values()) {
      yield* sql`insert into channel_member (id, workspace_id, channel_id, member_type, user_id, bot_id, role)
        values (${ulid()}, ${input.workspaceId}, ${id}, ${actor.type},
          ${actor.type === "user" ? actor.id : null}, ${actor.type === "bot" ? actor.id : null},
          ${actorKey(actor) === actorKey(input.creator) ? "admin" : "member"})`;
    }
    const row = yield* getChannel(sql, input.workspaceId, id);
    return yield* hydrateChannel(sql, input.workspaceId, row!, input.creator.type === "user" ? input.creator.id : "");
  });

/** Ensure a default Messages list and its Slack-like #general channel. */
export const ensureDefaultChannel = (sql: Sql, workspaceId: string, actor: Actor) =>
  Effect.gen(function* () {
    const list = yield* ensureDefaultList(sql, workspaceId, actor.type === "user" ? actor.id : null);
    const existing = yield* sql<ChannelRow>`
      select * from channel where workspace_id = ${workspaceId} and list_id = ${list.id}
      and kind = 'channel' and name = 'general' limit 1`;
    if (!existing[0]) {
      yield* createChannel(sql, {
        workspaceId,
        listId: list.id,
        kind: "channel",
        name: "general",
        topic: "Company-wide announcements and conversation",
        creator: actor,
        members: [],
      });
      return;
    }
    if (!(yield* isMember(sql, existing[0].id, actor))) yield* joinChannel(sql, workspaceId, existing[0].id, actor);
  });

export const findOrCreateDm = (sql: Sql, workspaceId: string, listId: string, a: Actor, b: Actor[]) =>
  Effect.gen(function* () {
    const ids = [...new Set([actorKey(a), ...b.map(actorKey)])].sort();
    const dmKey = ids.join("|");
    const existing = yield* sql<ChannelRow>`
      select * from channel where workspace_id = ${workspaceId} and list_id = ${listId}
      and kind = 'dm' and dm_key = ${dmKey} limit 1`;
    if (existing[0]) return yield* hydrateChannel(sql, workspaceId, existing[0], a.type === "user" ? a.id : "");
    return yield* createChannel(sql, { workspaceId, listId, kind: "dm", name: dmKey, dmKey, creator: a, members: b });
  });

export const updateChannel = (
  sql: Sql,
  workspaceId: string,
  id: string,
  patch: { name?: string; topic?: string | null; archived?: boolean; position?: number; listId?: string; isReadOnly?: boolean; sourceUrl?: string | null },
) =>
  Effect.gen(function* () {
    const fragments = [sql`updated_at = now()`];
    if (patch.name !== undefined) fragments.push(sql`name = ${patch.name}`);
    if (patch.topic !== undefined) fragments.push(sql`topic = ${patch.topic}`);
    if (patch.archived !== undefined) fragments.push(sql`archived_at = ${patch.archived ? nowIso() : null}`);
    if (patch.position !== undefined) fragments.push(sql`position = ${patch.position}`);
    if (patch.listId !== undefined) fragments.push(sql`list_id = ${patch.listId}`);
    if (patch.isReadOnly !== undefined) fragments.push(sql`is_read_only = ${patch.isReadOnly}`);
    if (patch.sourceUrl !== undefined) fragments.push(sql`source_url = ${patch.sourceUrl}`);
    const setClause = joinFragments(fragments, ", ");
    const rows = yield* sql<ChannelRow>`update channel set ${setClause} where workspace_id = ${workspaceId} and id = ${id} returning *`;
    return rows[0];
  });

export const deleteChannel = (sql: Sql, workspaceId: string, id: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const messageIds = yield* sql<{ id: string }>`select id from message where channel_id = ${id}`;
      const ids = messageIds.map((m) => m.id);
      if (ids.length) {
        const inIds = inList(ids);
        yield* sql`delete from reaction where message_id in ${inIds}`;
        yield* sql`delete from saved where message_id in ${inIds}`;
        yield* sql`delete from message_action where message_id in ${inIds}`;
      }
      yield* sql`delete from pin where channel_id = ${id}`;
      yield* sql`delete from draft where channel_id = ${id}`;
      yield* sql`delete from read_state where channel_id = ${id}`;
      yield* sql`delete from asset where channel_id = ${id}`;
      yield* sql`delete from message where channel_id = ${id}`;
      yield* sql`delete from channel_member where channel_id = ${id}`;
      yield* sql`delete from channel where workspace_id = ${workspaceId} and id = ${id}`;
    }),
  );

export const joinChannel = (sql: Sql, workspaceId: string, channelId: string, actor: Actor) =>
  sql`insert into channel_member (id, workspace_id, channel_id, member_type, user_id, bot_id, role)
    values (${ulid()}, ${workspaceId}, ${channelId}, ${actor.type},
      ${actor.type === "user" ? actor.id : null}, ${actor.type === "bot" ? actor.id : null}, ${"member"})`;

export const leaveChannel = (sql: Sql, channelId: string, actor: Actor) =>
  sql`delete from channel_member where channel_id = ${channelId} and ${actor.type === "user" ? sql`user_id = ${actor.id}` : sql`bot_id = ${actor.id}`}`;

// -- messages ------------------------------------------------------------------

export const hydrateMessages = (sql: Sql, workspaceId: string, viewer: Actor, rows: readonly MessageRow[]) =>
  Effect.gen(function* () {
    const ids = rows.map((r) => r.id);
    const bots = yield* botMap(sql, workspaceId);
    const reactions = ids.length
      ? yield* sql<ReactionRow>`select message_id, actor_id, emoji, id, workspace_id, created_at from reaction where message_id in ${inList(ids)}`
      : [];
    const pins = ids.length ? yield* sql<{ message_id: string }>`select message_id from pin where message_id in ${inList(ids)}` : [];
    const saved = ids.length
      ? yield* sql<{ message_id: string }>`select message_id from saved where message_id in ${inList(ids)} and user_id = ${
          viewer.type === "user" ? viewer.id : ""
        }`
      : [];
    const replyIds = rows.map((r) => r.reply_to_id).filter((v): v is string => v !== null);
    const replyRows = replyIds.length
      ? yield* sql<MessageRow>`select id, author_type, user_id, bot_id, author_name, text from message where id in ${inList(replyIds)}`
      : [];
    const userNames = userDisplayNameMap([...rows, ...replyRows].filter((r) => r.author_type === "user" && r.user_id).map((r) => r.user_id!));

    const nameOf = (r: { author_type: string; user_id: string | null; bot_id: string | null; author_name?: string | null }) =>
      r.author_name ?? (r.author_type === "bot" ? (bots.get(r.bot_id ?? "")?.name ?? "bot") : (userNames.get(r.user_id ?? "") ?? r.user_id ?? "user"));

    const pinSet = new Set(pins.map((p) => p.message_id));
    const savedSet = new Set(saved.map((s) => s.message_id));
    const replyMap = new Map(replyRows.map((r) => [r.id, { id: r.id, authorName: nameOf(r), snippet: (r.text ?? "").slice(0, 80) }]));

    return rows.map((r) => {
      const mine = reactions.filter((x) => x.message_id === r.id);
      const byEmoji = new Map<string, ReactionSummary>();
      const viewerKey = actorKey(viewer);
      for (const x of mine) {
        const entry = byEmoji.get(x.emoji) ?? { emoji: x.emoji, count: 0, mine: false };
        entry.count += 1;
        if (x.actor_id === viewerKey) entry.mine = true;
        byEmoji.set(x.emoji, entry);
      }
      return {
        id: r.id,
        channelId: r.channel_id,
        authorType: r.author_type,
        userId: r.user_id,
        botId: r.bot_id,
        authorName: nameOf(r),
        authorEmoji: r.author_type === "bot" ? (bots.get(r.bot_id ?? "")?.avatar_emoji ?? null) : null,
        authorAvatarUrl: r.author_avatar_url,
        externalId: r.external_id,
        sourceUrl: r.source_url,
        text: r.deleted_at ? "" : r.text,
        blocks: r.deleted_at ? null : ((parseJson(r.blocks) ?? null) as MessageBlock[] | null),
        replyToId: r.reply_to_id,
        replyTo: r.reply_to_id ? (replyMap.get(r.reply_to_id) ?? null) : null,
        editedAt: iso(r.edited_at),
        deletedAt: iso(r.deleted_at),
        createdAt: isoReq(r.created_at),
        reactions: [...byEmoji.values()],
        pinned: pinSet.has(r.id),
        saved: savedSet.has(r.id),
      };
    });
  });

export interface PostOpts {
  /** Pagination cursor: "<createdAtISO>~<id>". */
  before?: string | null;
  limit?: number;
}

export const listMessages = (sql: Sql, workspaceId: string, channelId: string, viewer: Actor, opts: PostOpts = {}) =>
  Effect.gen(function* () {
    const limit = Math.min(opts.limit ?? 50, 100);
    let rows: readonly MessageRow[];
    if (opts.before) {
      const [isoTs, id] = opts.before.split("~");
      const at = new Date(isoTs);
      if (Number.isNaN(at.getTime())) {
        rows = yield* sql<MessageRow>`select * from message where channel_id = ${channelId} and rolled_back_at is null
          order by created_at desc limit ${limit}`;
      } else {
        const atIso = at.toISOString();
        rows = yield* sql<MessageRow>`select * from message where channel_id = ${channelId} and rolled_back_at is null
          and (created_at < ${atIso} or (created_at = ${atIso} and id < ${id ?? ""}))
          order by created_at desc limit ${limit}`;
      }
    } else {
      rows = yield* sql<MessageRow>`select * from message where channel_id = ${channelId} and rolled_back_at is null
        order by created_at desc limit ${limit}`;
    }
    const ordered = [...rows].reverse();
    const messages = yield* hydrateMessages(sql, workspaceId, viewer, ordered);
    const next = ordered.length === limit ? `${iso(ordered[0]!.created_at)}~${ordered[0]!.id}` : null;
    return { messages, next };
  });

export interface PostMessageInput {
  workspaceId: string;
  channelId: string;
  author: Actor;
  text: string;
  blocks?: MessageBlock[] | null;
  replyToId?: string | null;
  /** Caller-chosen id (idempotent posts by runtime plugins); default: a fresh ulid. */
  id?: string;
}

export interface PostMessageResult {
  message: Message;
  /** User actors that should get a notification (mentions + DM recipients). */
  notifyUserIds: string[];
  notification: { kind: "mention" | "dm" | "channel"; title: string; body: string };
}

export const postMessage = (sql: Sql, input: PostMessageInput, mentionUserIds: string[] = []) =>
  Effect.gen(function* () {
    const channel = yield* getChannel(sql, input.workspaceId, input.channelId);
    if (!channel) return { error: "channel_not_found" } as const;
    if (channel.archived_at) return { error: "channel_archived" } as const;

    // Clamp replies to roots (single-level threads).
    let replyToId: string | null = null;
    if (input.replyToId) {
      const target = yield* sql<{ id: string; channel_id: string; reply_to_id: string | null }>`
        select id, channel_id, reply_to_id from message where id = ${input.replyToId}`;
      if (!target[0] || target[0].channel_id !== input.channelId) return { error: "reply_target_not_found" } as const;
      replyToId = target[0].reply_to_id ?? target[0].id;
    }

    const id = input.id ?? ulid();
    yield* sql`insert into message (
      id, workspace_id, channel_id, author_type, user_id, bot_id, author_name, author_avatar_url,
      external_id, source_url, text, blocks, reply_to_id
    ) values (
      ${id}, ${input.workspaceId}, ${input.channelId}, ${input.author.type},
      ${input.author.type === "user" ? input.author.id : null}, ${input.author.type === "bot" ? input.author.id : null},
      ${null}, ${null}, ${null}, ${null}, ${input.text},
      ${input.blocks ? JSON.stringify(input.blocks) : null}, ${replyToId}
    )`;
    yield* sql`update channel set last_message_at = now(), updated_at = now() where id = ${input.channelId}`;

    const row = yield* getMessage(sql, input.workspaceId, id);
    const messages = yield* hydrateMessages(sql, input.workspaceId, input.author, [row!]);
    const message = messages[0]!;

    // Notification targets: explicit mentions + everyone else in a DM.
    const notify = new Set(mentionUserIds);
    let kind: "mention" | "dm" | "channel" = "mention";
    let title = `New mention in ${channel.kind === "dm" ? "DM" : `#${channel.name}`}`;
    if (channel.kind === "dm") {
      kind = "dm";
      title = `Direct message from ${message.authorName}`;
      const others = yield* sql<{ user_id: string | null }>`
        select user_id from channel_member where channel_id = ${input.channelId} and member_type = 'user'`;
      for (const m of others) if (m.user_id && m.user_id !== (input.author.type === "user" ? input.author.id : null)) notify.add(m.user_id);
    }
    return { message, notifyUserIds: [...notify], notification: { kind, title, body: message.text.slice(0, 200) } };
  });

export const editMessage = (sql: Sql, workspaceId: string, id: string, patch: { text?: string; blocks?: MessageBlock[] | null }) =>
  Effect.gen(function* () {
    const fragments = [sql`edited_at = now()`];
    if (patch.text !== undefined) fragments.push(sql`text = ${patch.text}`);
    if (patch.blocks !== undefined) fragments.push(sql`blocks = ${patch.blocks ? JSON.stringify(patch.blocks) : null}`);
    const setClause = joinFragments(fragments, ", ");
    const rows = yield* sql<MessageRow>`update message set ${setClause} where workspace_id = ${workspaceId} and id = ${id} returning *`;
    return rows[0];
  });

export const deleteMessage = (sql: Sql, workspaceId: string, id: string) =>
  sql`update message set deleted_at = now(), text = '', blocks = null where workspace_id = ${workspaceId} and id = ${id}`;

// -- reactions -------------------------------------------------------------------

export const summarizeReactions = (sql: Sql, messageId: string, viewer: Actor) =>
  Effect.gen(function* () {
    const rows = yield* sql<ReactionRow>`select actor_id, emoji from reaction where message_id = ${messageId}`;
    const viewerKey = actorKey(viewer);
    const byEmoji = new Map<string, ReactionSummary>();
    for (const r of rows) {
      const entry = byEmoji.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
      entry.count += 1;
      if (r.actor_id === viewerKey) entry.mine = true;
      byEmoji.set(r.emoji, entry);
    }
    return [...byEmoji.values()];
  });

export const toggleReaction = (sql: Sql, workspaceId: string, messageId: string, actor: Actor, emoji: string) =>
  Effect.gen(function* () {
    const existing = yield* sql<ReactionRow>`
      select * from reaction where message_id = ${messageId} and actor_id = ${actorKey(actor)} and emoji = ${emoji}`;
    if (existing[0]) {
      yield* sql`delete from reaction where id = ${existing[0].id}`;
    } else {
      yield* sql`insert into reaction (id, workspace_id, message_id, actor_id, emoji)
        values (${ulid()}, ${workspaceId}, ${messageId}, ${actorKey(actor)}, ${emoji})`;
    }
    return yield* summarizeReactions(sql, messageId, actor);
  });

// -- pins / saved / drafts / read state --------------------------------------------

export const togglePin = (sql: Sql, workspaceId: string, channelId: string, messageId: string, actor: Actor) =>
  Effect.gen(function* () {
    const existing = yield* sql<PinRow>`select * from pin where message_id = ${messageId}`;
    if (existing[0]) {
      yield* sql`delete from pin where id = ${existing[0].id}`;
      return false;
    }
    yield* sql`insert into pin (id, workspace_id, channel_id, message_id, pinned_by)
      values (${ulid()}, ${workspaceId}, ${channelId}, ${messageId}, ${actorKey(actor)})`;
    return true;
  });

export const listPins = (sql: Sql, workspaceId: string, channelId: string, viewer: Actor) =>
  Effect.gen(function* () {
    const rows: readonly MessageRow[] = yield* sql<MessageRow>`
      select m.* from pin p inner join message m on m.id = p.message_id
      where p.channel_id = ${channelId} order by p.created_at desc`;
    return yield* hydrateMessages(sql, workspaceId, viewer, rows);
  });

export const toggleSaved = (sql: Sql, workspaceId: string, messageId: string, userId: string) =>
  Effect.gen(function* () {
    const existing = yield* sql<SavedRow>`select * from saved where message_id = ${messageId} and user_id = ${userId}`;
    if (existing[0]) {
      yield* sql`delete from saved where id = ${existing[0].id}`;
      return false;
    }
    yield* sql`insert into saved (id, workspace_id, message_id, user_id) values (${ulid()}, ${workspaceId}, ${messageId}, ${userId})`;
    return true;
  });

export const listSaved = (sql: Sql, workspaceId: string, viewer: Actor) =>
  Effect.gen(function* () {
    const rows = yield* sql<MessageRow>`
      select m.* from saved s inner join message m on m.id = s.message_id
      where s.user_id = ${viewer.id} order by s.created_at desc`;
    return yield* hydrateMessages(sql, workspaceId, viewer, rows);
  });

export const getDraft = (sql: Sql, channelId: string, userId: string) =>
  sql<DraftRow>`select * from draft where channel_id = ${channelId} and user_id = ${userId}`.pipe(Effect.map((rows) => rows[0]));

export const saveDraft = (sql: Sql, workspaceId: string, channelId: string, userId: string, text: string) =>
  Effect.gen(function* () {
    const existing = yield* getDraft(sql, channelId, userId);
    if (existing) {
      yield* sql`update draft set text = ${text}, updated_at = now() where id = ${existing.id}`;
    } else {
      yield* sql`insert into draft (id, workspace_id, channel_id, user_id, text)
        values (${ulid()}, ${workspaceId}, ${channelId}, ${userId}, ${text})`;
    }
  });

export const markRead = (sql: Sql, workspaceId: string, channelId: string, userId: string, messageId: string | null) =>
  Effect.gen(function* () {
    const rows = yield* sql<ReadStateRow>`select * from read_state where channel_id = ${channelId} and user_id = ${userId}`;
    if (rows[0]) {
      yield* sql`update read_state set last_read_message_id = ${messageId}, updated_at = now() where id = ${rows[0].id}`;
    } else {
      yield* sql`insert into read_state (id, workspace_id, channel_id, user_id, last_read_message_id)
        values (${ulid()}, ${workspaceId}, ${channelId}, ${userId}, ${messageId})`;
    }
  });

// -- search -----------------------------------------------------------------------

export const searchMessages = (sql: Sql, workspaceId: string, q: string, viewer: Actor, spaceIds: string[], limit = 50) =>
  Effect.gen(function* () {
    const lists = yield* sql<{ id: string; space_id: string | null }>`
      select id, space_id from conversation_list where workspace_id = ${workspaceId}`;
    const visibleListIds = new Set(
      lists.filter((list) => list.space_id === null || spaceIds.length === 0 || spaceIds.includes(list.space_id)).map((list) => list.id),
    );
    const channels = yield* sql<{ id: string; kind: string; list_id: string | null }>`
      select id, kind, list_id from channel where workspace_id = ${workspaceId}`;
    const memberRows = yield* sql<{ channel_id: string }>`
      select channel_id from channel_member where workspace_id = ${workspaceId} and ${
        viewer.type === "user" ? sql`user_id = ${viewer.id}` : sql`bot_id = ${viewer.id}`
      }`;
    const memberIds = new Set(memberRows.map((m) => m.channel_id));
    const visibleIds = channels
      .filter((channel) => (!channel.list_id || visibleListIds.has(channel.list_id)) && (channel.kind === "channel" || memberIds.has(channel.id)))
      .map((channel) => channel.id);
    if (!visibleIds.length) return [];
    const rows = yield* sql<MessageRow>`
      select * from message where workspace_id = ${workspaceId}
        and channel_id in ${inList(visibleIds)} and deleted_at is null
        and text ilike ${"%" + q + "%"}
      order by created_at desc limit ${limit}`;
    return yield* hydrateMessages(sql, workspaceId, viewer, rows);
  });

// -- bots ---------------------------------------------------------------------------

export const listBots = (sql: Sql, workspaceId: string) =>
  Effect.map(sql<BotRow>`select * from bot where workspace_id = ${workspaceId} order by created_at asc`, (rows) =>
    rows.map((b) => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      avatarEmoji: b.avatar_emoji,
      description: b.description,
      createdAt: isoReq(b.created_at),
    })),
  );

export const createBot = (
  sql: Sql,
  workspaceId: string,
  input: { name: string; kind?: string; apiKeyId?: string | null; avatarEmoji?: string | null; description?: string | null },
) =>
  Effect.gen(function* () {
    const id = ulid();
    const ts = nowIso();
    yield* sql`insert into bot (id, workspace_id, name, kind, api_key_id, avatar_emoji, description)
      values (${id}, ${workspaceId}, ${input.name}, ${input.kind ?? "generic"}, ${input.apiKeyId ?? null},
        ${input.avatarEmoji ?? null}, ${input.description ?? null})`;
    return {
      id,
      name: input.name,
      kind: input.kind ?? "generic",
      avatarEmoji: input.avatarEmoji ?? null,
      description: input.description ?? null,
      createdAt: ts,
    };
  });

export const findBotByName = (sql: Sql, workspaceId: string, name: string) =>
  sql<BotRow>`select * from bot where workspace_id = ${workspaceId} and name = ${name}`.pipe(Effect.map((rows) => rows[0]));

export const findBotByApiKey = (sql: Sql, workspaceId: string, apiKeyId: string) =>
  apiKeyId
    ? sql<BotRow>`select * from bot where workspace_id = ${workspaceId} and api_key_id = ${apiKeyId}`.pipe(Effect.map((rows) => rows[0]))
    : Effect.succeed(undefined);

// -- interactive bot message actions ----------------------------------------------------

export const createMessageAction = (
  sql: Sql,
  input: { workspaceId: string; messageId: string; channelId: string; botId: string; actionId: string; value?: string | null; userId: string },
) =>
  Effect.gen(function* () {
    const id = ulid();
    const createdAt = nowIso();
    yield* sql`insert into message_action (id, workspace_id, message_id, channel_id, bot_id, action_id, value, user_id)
      values (${id}, ${input.workspaceId}, ${input.messageId}, ${input.channelId}, ${input.botId}, ${input.actionId},
        ${input.value ?? null}, ${input.userId})`;
    return {
      id,
      messageId: input.messageId,
      channelId: input.channelId,
      botId: input.botId,
      actionId: input.actionId,
      value: input.value ?? null,
      userId: input.userId,
      acknowledgedAt: null,
      createdAt,
    };
  });

export const listMessageActions = (sql: Sql, workspaceId: string, botId: string, includeAcknowledged = false) =>
  Effect.map(
    sql<MessageActionRow>`
      select * from message_action where workspace_id = ${workspaceId} and bot_id = ${botId}
      ${includeAcknowledged ? sql`` : sql`and acknowledged_at is null`}
      order by created_at asc limit ${100}`,
    (rows) =>
      rows.map((r) => ({
        id: r.id,
        messageId: r.message_id,
        channelId: r.channel_id,
        botId: r.bot_id,
        actionId: r.action_id,
        value: r.value,
        userId: r.user_id,
        acknowledgedAt: iso(r.acknowledged_at),
        createdAt: isoReq(r.created_at),
      })),
  );

export const acknowledgeMessageAction = (sql: Sql, workspaceId: string, botId: string, id: string) =>
  Effect.map(
    sql<{ id: string }>`update message_action set acknowledged_at = now()
      where workspace_id = ${workspaceId} and bot_id = ${botId} and id = ${id} returning id`,
    (rows) => rows.length > 0,
  );

// -- read-only conversation import --------------------------------------------------------

export const importConversationMessages = (
  sql: Sql,
  input: {
    workspaceId: string;
    channelId: string;
    messages: Array<{ externalId: string; senderName: string; senderAvatarUrl?: string | null; text: string; sourceUrl?: string | null; sentAt: string }>;
  },
) =>
  Effect.gen(function* () {
    const channel = yield* getChannel(sql, input.workspaceId, input.channelId);
    if (!channel || !channel.is_read_only) return { inserted: 0, duplicate: 0 };
    let inserted = 0;
    let duplicate = 0;
    let newestAt: string | null = iso(channel.last_message_at);
    for (const incoming of input.messages) {
      const exists = yield* sql<{ id: string }>`
        select id from message where channel_id = ${channel.id} and external_id = ${incoming.externalId}`;
      if (exists[0]) {
        duplicate += 1;
        continue;
      }
      const sentAt = new Date(incoming.sentAt).toISOString();
      yield* sql`insert into message (
        id, workspace_id, channel_id, author_type, user_id, bot_id, author_name, author_avatar_url,
        external_id, source_url, text, blocks, reply_to_id, created_at
      ) values (
        ${ulid()}, ${input.workspaceId}, ${channel.id}, ${"bot"}, ${null}, ${null},
        ${incoming.senderName}, ${incoming.senderAvatarUrl ?? null}, ${incoming.externalId},
        ${incoming.sourceUrl ?? channel.source_url}, ${incoming.text}, ${null}, ${null}, ${sentAt}
      )`;
      inserted += 1;
      if (!newestAt || sentAt > newestAt) newestAt = sentAt;
    }
    if (newestAt) yield* sql`update channel set last_message_at = ${newestAt}, updated_at = now() where id = ${channel.id}`;
    return { inserted, duplicate };
  });

// -- assets ---------------------------------------------------------------------------

export const createAsset = (
  sql: Sql,
  input: { workspaceId: string; channelId: string | null; uploader: string; filename: string; contentType: string | null; size: number; storageKey: string },
) =>
  Effect.gen(function* () {
    const id = ulid();
    const ts = nowIso();
    yield* sql`insert into asset (id, workspace_id, channel_id, uploader_actor_id, filename, content_type, size, storage_key)
      values (${id}, ${input.workspaceId}, ${input.channelId}, ${input.uploader}, ${input.filename},
        ${input.contentType}, ${input.size}, ${input.storageKey})`;
    return { id, channelId: input.channelId, filename: input.filename, contentType: input.contentType, size: input.size, createdAt: ts };
  });

export const getAsset = (sql: Sql, workspaceId: string, id: string) =>
  sql<AssetRow>`select * from asset where workspace_id = ${workspaceId} and id = ${id}`.pipe(Effect.map((rows) => rows[0]));

export const listAssets = (sql: Sql, workspaceId: string, channelId: string) =>
  Effect.map(sql<AssetRow>`select * from asset where workspace_id = ${workspaceId} and channel_id = ${channelId} order by created_at desc`, (rows) =>
    rows.map((a) => ({ id: a.id, channelId: a.channel_id, filename: a.filename, contentType: a.content_type, size: a.size, createdAt: isoReq(a.created_at) })),
  );
