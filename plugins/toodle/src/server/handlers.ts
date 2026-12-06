import { Effect, Schema } from "effect";
import { PluginDatabase, PluginClient } from "@twodb/plugin-sdk/server";
import { z } from "zod";
import { allowsSpace, scope, type Scope } from "./scope.js";
import { badRequest, decode, fail, forbidden, notFound, safe } from "./errors.js";
import { Hub } from "./hub.js";
import * as repo from "./repository.js";
import { collectMentions, blocksToText, messageBlocks, type MessageBlock } from "../shared/blocks.js";
import { botActor, userActor, type Actor } from "../shared/actors.js";
import type { ChannelRow } from "./repository.js";
import { onAction, onMessagePosted, runtimeHandlers } from "./runtime.js";

const ok = { ok: true as const };

/** Non-empty trimmed string. */
const NonEmptyString = Schema.String.pipe(Schema.minLength(1));

// --- input schemas -----------------------------------------------------------

class CreateChannelInput extends Schema.Class<CreateChannelInput>("CreateChannelInput")({
  name: NonEmptyString,
  topic: Schema.NullOr(Schema.String),
  listId: Schema.optional(Schema.String),
  botIds: Schema.optional(Schema.Array(Schema.String)),
}) {}

class UpdateChannelInput extends Schema.Class<UpdateChannelInput>("UpdateChannelInput")({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  topic: Schema.optional(Schema.NullOr(Schema.String)),
  archived: Schema.optional(Schema.Boolean),
  position: Schema.optional(Schema.Number),
  listId: Schema.optional(Schema.String),
  isReadOnly: Schema.optional(Schema.Boolean),
  sourceUrl: Schema.optional(Schema.NullOr(Schema.String)),
}) {}

class IdInput extends Schema.Class<IdInput>("IdInput")({ id: Schema.String }) {}

class CreateDmInput extends Schema.Class<CreateDmInput>("CreateDmInput")({
  userIds: Schema.optional(Schema.Array(Schema.String)),
  botIds: Schema.optional(Schema.Array(Schema.String)),
  listId: Schema.optional(Schema.String),
}) {}

class ListMessagesInput extends Schema.Class<ListMessagesInput>("ListMessagesInput")({
  channelId: Schema.String,
  before: Schema.optional(Schema.NullOr(Schema.String)),
  limit: Schema.optional(Schema.Number),
}) {}

const BlocksInput = Schema.parseJson(Schema.Array(Schema.Unknown));

class PostMessageInput extends Schema.Class<PostMessageInput>("PostMessageInput")({
  channelId: Schema.String,
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.Array(Schema.Unknown)),
  replyToId: Schema.optional(Schema.String),
}) {}

class EditMessageInput extends Schema.Class<EditMessageInput>("EditMessageInput")({
  id: Schema.String,
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
}) {}

class ReactionInput extends Schema.Class<ReactionInput>("ReactionInput")({ id: Schema.String, emoji: NonEmptyString }) {}

class ActionClickInput extends Schema.Class<ActionClickInput>("ActionClickInput")({
  id: Schema.String,
  actionId: Schema.String,
  value: Schema.optional(Schema.String),
}) {}

class DraftInput extends Schema.Class<DraftInput>("DraftInput")({ channelId: Schema.String, text: Schema.optional(Schema.String) }) {}

class ReadInput extends Schema.Class<ReadInput>("ReadInput")({ id: Schema.String, messageId: Schema.optional(Schema.NullOr(Schema.String)) }) {}

class AssetUploadInput extends Schema.Class<AssetUploadInput>("AssetUploadInput")({
  channelId: Schema.String,
  filename: NonEmptyString,
  contentType: Schema.optional(Schema.String),
  dataBase64: NonEmptyString,
}) {}

class CreateBotInput extends Schema.Class<CreateBotInput>("CreateBotInput")({
  name: NonEmptyString,
  kind: Schema.optional(Schema.String),
  avatarEmoji: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
}) {}

class BotPostAsInput extends Schema.Class<BotPostAsInput>("BotPostAsInput")({
  botId: Schema.String,
  channelId: Schema.String,
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.Array(Schema.Unknown)),
  replyToId: Schema.optional(Schema.String),
}) {}

class BotPostInput extends Schema.Class<BotPostInput>("BotPostInput")({
  channelId: Schema.optional(Schema.String),
  channelName: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.Array(Schema.Unknown)),
  replyToId: Schema.optional(Schema.String),
}) {}

class ListActionsInput extends Schema.Class<ListActionsInput>("ListActionsInput")({
  includeAcknowledged: Schema.optional(Schema.Boolean),
}) {}

class CreateListInput extends Schema.Class<CreateListInput>("CreateListInput")({
  name: NonEmptyString,
  spaceId: Schema.optional(Schema.NullOr(Schema.String)),
}) {}

class UpdateListInput extends Schema.Class<UpdateListInput>("UpdateListInput")({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  spaceId: Schema.optional(Schema.NullOr(Schema.String)),
  position: Schema.optional(Schema.Number),
}) {}

class CreateConversationInput extends Schema.Class<CreateConversationInput>("CreateConversationInput")({
  listId: Schema.String,
  name: NonEmptyString,
  kind: Schema.optional(Schema.Literal("channel", "dm")),
  topic: Schema.optional(Schema.String),
  isReadOnly: Schema.optional(Schema.Boolean),
  sourceProvider: Schema.optional(Schema.String),
  sourceExternalId: Schema.optional(Schema.String),
  sourceUrl: Schema.optional(Schema.String),
  avatarUrl: Schema.optional(Schema.String),
}) {}

class ImportMessagesInput extends Schema.Class<ImportMessagesInput>("ImportMessagesInput")({
  conversationId: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      externalId: Schema.String,
      senderName: Schema.String,
      senderAvatarUrl: Schema.optional(Schema.NullOr(Schema.String)),
      text: Schema.String,
      sourceUrl: Schema.optional(Schema.NullOr(Schema.String)),
      sentAt: Schema.optional(Schema.String),
    }),
  ),
}) {}

class SearchInput extends Schema.Class<SearchInput>("SearchInput")({ q: NonEmptyString, limit: Schema.optional(Schema.Number) }) {}

// --- helpers ------------------------------------------------------------------

/** Session users act as themselves; automation invocations act as their bound bot (auto-provisioned). */
const requireActor = (sc: Scope) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    if (sc.kind === "session") {
      if (!sc.userId) return yield* fail("unauthorized", "unauthorized");
      return { actor: userActor(sc.userId), botId: null };
    }
    // Automation (API key): resolve to a bot; auto-provision a generic one so agents bootstrap.
    const key = `user:${sc.userId ?? "anon"}`;
    const byKey = yield* repo.findBotByApiKey(sql, sc.workspaceId, key);
    if (byKey) return { actor: botActor(byKey.id), botId: byKey.id };
    const created = yield* repo.createBot(sql, sc.workspaceId, {
      name: `bot-${(sc.userId ?? "anon").slice(0, 8)}`,
      apiKeyId: key,
      kind: "agent",
    });
    return { actor: botActor(created.id), botId: created.id };
  });

const requireSession = (sc: Scope): Effect.Effect<string, import("@twodb/plugin-sdk/server").HostError> =>
  sc.kind === "session" && sc.userId ? Effect.succeed(sc.userId) : fail("session_required", "session_required");

/** Channel access gate: exists, list's Space is visible, DMs require membership. */
const requireChannelAccess = (sc: Scope, actor: Actor, channelId: string) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const channel = yield* repo.getChannel(sql, sc.workspaceId, channelId);
    if (!channel) return yield* notFound("channel");
    if (channel.list_id) {
      const list = yield* repo.getConversationList(sql, sc.workspaceId, channel.list_id);
      if (!list || !allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
    }
    if (channel.kind === "dm" && !(yield* repo.isMember(sql, channelId, actor))) return yield* forbidden("not_a_member");
    return channel;
  });

const requireMessageAccess = (sc: Scope, actor: Actor, messageId: string) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const message = yield* repo.getMessage(sql, sc.workspaceId, messageId);
    if (!message) return yield* notFound("message");
    if (!(yield* repo.isMember(sql, message.channel_id, actor))) return yield* forbidden("not_a_member");
    return message;
  });

const requireWritable = (channel: ChannelRow): Effect.Effect<void, import("@twodb/plugin-sdk/server").HostError> =>
  channel.is_read_only ? fail("conversation_read_only", "conversation_read_only") : Effect.void;

/** Validate {text, blocks} like the legacy Fastify parser: blocks win; text fallback derived from blocks. */
const parseBlocksOrText = (body: { text?: string | undefined; blocks?: readonly unknown[] | null | undefined }) =>
  Effect.gen(function* () {
    if (body.blocks !== undefined && body.blocks !== null) {
      const parsed = yield* Effect.try({
        try: () => messageBlocks.parse(body.blocks),
        catch: (error) => badRequest("invalid_blocks", error instanceof Error ? error.message.split("\n")[0]! : "bad shape"),
      });
      const text = typeof body.text === "string" && body.text.trim() ? body.text.trim() : blocksToText(parsed);
      return { text, blocks: parsed as MessageBlock[] };
    }
    if (typeof body.text === "string" && body.text.trim()) return { text: body.text.trim(), blocks: null };
    return yield* badRequest("invalid_body", "invalid_body");
  });

/** Mention ids from blocks + @name text mentions resolved against channel members. */
const mentionUserIds = (sc: Scope, channelId: string, text: string, blocks: MessageBlock[] | null) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const ids = new Set<string>();
    if (blocks) for (const m of collectMentions(blocks)) if (m.kind === "user") ids.add(m.id);
    const members = yield* repo.memberPayloads(sql, sc.workspaceId, channelId);
    const textMentions = [...text.matchAll(/@([\w.-]+)/g)].map((m) => m[1]!.toLowerCase());
    for (const m of members) {
      if (m.type === "user" && m.userId && textMentions.includes(m.name.toLowerCase())) ids.add(m.userId);
    }
    return [...ids];
  });

// --- handlers ------------------------------------------------------------------

export const handlers = {
  // --- overview ----------------------------------------------------------------

  "overview.get": () =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const sql = yield* PluginDatabase;
        const actor = userActor(userId);
        yield* repo.ensureDefaultChannel(sql, sc.workspaceId, actor);
        const defaultList = yield* repo.ensureDefaultList(sql, sc.workspaceId, userId);
        const lists = yield* repo.listConversationLists(sql, sc.workspaceId, sc.spaceIds, userId);
        const channels = yield* repo.listChannels(sql, sc.workspaceId, userId, defaultList.id);
        return { lists, channels, defaultListId: defaultList.id };
      }),
    ),

  // --- channels ----------------------------------------------------------------

  "channels.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(Schema.Struct({ listId: Schema.optional(Schema.String) }), input ?? {});
        const sql = yield* PluginDatabase;
        const listId = body.listId ?? (yield* repo.ensureDefaultList(sql, sc.workspaceId, userId)).id;
        return yield* repo.listChannels(sql, sc.workspaceId, userId, listId);
      }),
    ),

  "channels.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(CreateChannelInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const defaultList = yield* repo.ensureDefaultList(sql, sc.workspaceId, userId);
        const listId = body.listId ?? defaultList.id;
        const list = yield* repo.getConversationList(sql, sc.workspaceId, listId);
        if (!list) return yield* notFound("list");
        if (!allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
        const name = body.name.trim();
        const existing = yield* sql<{ id: string }>`
          select id from channel where workspace_id = ${sc.workspaceId} and list_id = ${listId}
          and kind = 'channel' and name = ${name}`;
        if (existing[0]) return yield* fail("channel_exists", "channel_exists");
        const bots = new Map((yield* sql<repo.BotRow>`select id from bot where workspace_id = ${sc.workspaceId}`).map((b) => [b.id, b]));
        const members: Actor[] = (body.botIds ?? []).filter((id) => bots.has(id)).map((id) => botActor(id));
        const channel = yield* repo.createChannel(sql, {
          workspaceId: sc.workspaceId,
          listId,
          kind: "channel",
          name,
          topic: body.topic ?? null,
          creator: userActor(userId),
          members,
        });
        hub.publish(sc.workspaceId, { type: "channel_created", channel });
        return channel;
      }),
    ),

  "channels.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const channel = yield* requireChannelAccess(sc, actor, body.id);
        return yield* repo.hydrateChannel(sql, sc.workspaceId, channel, sc.userId ?? "");
      }),
    ),

  "channels.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(UpdateChannelInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        yield* requireChannelAccess(sc, userActor(userId), body.id);
        const members = yield* repo.memberPayloads(sql, sc.workspaceId, body.id);
        if (!members.some((m) => m.userId === userId && m.role === "admin")) return yield* forbidden("admin_required");
        const patch: Parameters<typeof repo.updateChannel>[3] = {};
        if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
        if (body.topic !== undefined) patch.topic = body.topic;
        if (body.archived !== undefined) patch.archived = body.archived;
        if (typeof body.position === "number") patch.position = body.position;
        if (typeof body.listId === "string") {
          const target = yield* repo.getConversationList(sql, sc.workspaceId, body.listId);
          if (!target) return yield* notFound("list");
          if (!allowsSpace(sc, target.space_id)) return yield* forbidden("space_not_accessible");
          patch.listId = body.listId;
        }
        if (typeof body.isReadOnly === "boolean") patch.isReadOnly = body.isReadOnly;
        if (body.sourceUrl !== undefined) patch.sourceUrl = body.sourceUrl;
        if (!Object.keys(patch).length) return yield* badRequest("empty_update");
        const row = yield* repo.updateChannel(sql, sc.workspaceId, body.id, patch);
        const hydrated = row ? yield* repo.hydrateChannel(sql, sc.workspaceId, row, userId) : null;
        if (hydrated) yield* hub.publishToChannel(sc.workspaceId, body.id, { type: "channel_updated", channel: hydrated });
        return hydrated;
      }),
    ),

  "channels.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        yield* requireChannelAccess(sc, userActor(userId), body.id);
        const members = yield* repo.memberPayloads(sql, sc.workspaceId, body.id);
        if (!members.some((m) => m.userId === userId && m.role === "admin")) return yield* forbidden("admin_required");
        const recipientIds = members.flatMap((m) => (m.type === "user" && m.userId ? [m.userId] : []));
        yield* repo.deleteChannel(sql, sc.workspaceId, body.id);
        hub.publishToUsers(sc.workspaceId, recipientIds, { type: "channel_deleted", id: body.id });
        return ok;
      }),
    ),

  "channels.join": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const channel = yield* repo.getChannel(sql, sc.workspaceId, body.id);
        if (!channel) return yield* notFound("channel");
        if (channel.kind === "dm") return yield* forbidden("dm_invite_required");
        if (!(yield* repo.isMember(sql, body.id, actor))) yield* repo.joinChannel(sql, sc.workspaceId, body.id, actor);
        return ok;
      }),
    ),

  "channels.leave": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        yield* repo.leaveChannel(yield* PluginDatabase, body.id, actor);
        return ok;
      }),
    ),

  "dms.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(CreateDmInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const defaultList = yield* repo.ensureDefaultList(sql, sc.workspaceId, userId);
        const listId = body.listId ?? defaultList.id;
        const list = yield* repo.getConversationList(sql, sc.workspaceId, listId);
        if (!list) return yield* notFound("list");
        if (!allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
        const others = body.userIds ?? [];
        const botIds = body.botIds ?? [];
        if (!others.length && !botIds.length) return yield* badRequest("no_recipients");
        const targets: Actor[] = others.map(userActor);
        const bots = new Map((yield* sql<repo.BotRow>`select id from bot where workspace_id = ${sc.workspaceId}`).map((b) => [b.id, b]));
        for (const id of botIds) if (bots.has(id)) targets.push(botActor(id));
        const channel = yield* repo.findOrCreateDm(sql, sc.workspaceId, listId, userActor(userId), targets);
        const memberIds = channel.members.flatMap((m) => (m.type === "user" && m.userId ? [m.userId] : []));
        hub.publishToUsers(sc.workspaceId, memberIds, { type: "channel_created", channel });
        return channel;
      }),
    ),

  // --- messages ----------------------------------------------------------------

  "messages.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(ListMessagesInput, input);
        yield* requireChannelAccess(sc, actor, body.channelId);
        return yield* repo.listMessages(yield* PluginDatabase, sc.workspaceId, body.channelId, actor, {
          before: body.before ?? null,
          limit: body.limit,
        });
      }),
    ),

  "messages.post": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(PostMessageInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const channel = yield* requireChannelAccess(sc, actor, body.channelId);
        yield* requireWritable(channel);
        if (!(yield* repo.isMember(sql, body.channelId, actor))) yield* repo.joinChannel(sql, sc.workspaceId, body.channelId, actor);
        const parsed = yield* parseBlocksOrText(body);
        const mentions = yield* mentionUserIds(sc, body.channelId, parsed.text, parsed.blocks);
        const result = yield* repo.postMessage(
          sql,
          {
            workspaceId: sc.workspaceId,
            channelId: body.channelId,
            author: actor,
            text: parsed.text,
            blocks: parsed.blocks,
            replyToId: body.replyToId ?? null,
          },
          mentions,
        );
        if ("error" in result) return yield* badRequest((result as { error: string }).error);
        yield* hub.publishPosted(sc.workspaceId, result);
        // People talking to a runtime bot (decode collaborator): queue a durable event for its owner plugin.
        yield* onMessagePosted(sql, sc.workspaceId, result.message).pipe(Effect.catchAll(() => Effect.void));
        return result.message;
      }),
    ),

  "messages.edit": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(EditMessageInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const row = yield* requireMessageAccess(sc, actor, body.id);
        const channel = yield* repo.getChannel(sql, sc.workspaceId, row.channel_id);
        if (!channel) return yield* notFound("channel");
        yield* requireWritable(channel);
        const mine = actor.type === "user" ? row.user_id === actor.id : row.bot_id === actor.id;
        if (!mine) return yield* forbidden("not_author");
        const parsed = yield* parseBlocksOrText(body);
        const fresh = yield* repo.editMessage(sql, sc.workspaceId, body.id, { text: parsed.text, blocks: parsed.blocks });
        const messages = yield* repo.hydrateMessages(sql, sc.workspaceId, actor, [fresh!]);
        const message = messages[0]!;
        yield* hub.publishToChannel(sc.workspaceId, message.channelId, { type: "message_edited", channelId: message.channelId, message });
        return message;
      }),
    ),

  "messages.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const row = yield* requireMessageAccess(sc, actor, body.id);
        const channel = yield* repo.getChannel(sql, sc.workspaceId, row.channel_id);
        if (!channel) return yield* notFound("channel");
        yield* requireWritable(channel);
        const mine = actor.type === "user" ? row.user_id === actor.id : row.bot_id === actor.id;
        if (!mine) return yield* forbidden("not_author");
        yield* repo.deleteMessage(sql, sc.workspaceId, body.id);
        yield* hub.publishToChannel(sc.workspaceId, row.channel_id, { type: "message_deleted", channelId: row.channel_id, messageId: body.id });
        return ok;
      }),
    ),

  "messages.react": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(ReactionInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const row = yield* requireMessageAccess(sc, actor, body.id);
        const channel = yield* repo.getChannel(sql, sc.workspaceId, row.channel_id);
        if (!channel) return yield* notFound("channel");
        yield* requireWritable(channel);
        const reactions = yield* repo.toggleReaction(sql, sc.workspaceId, body.id, actor, body.emoji.trim());
        // `mine` is viewer-specific; publish a separately hydrated summary to each human member.
        const members = yield* repo.memberPayloads(sql, sc.workspaceId, row.channel_id);
        for (const member of members) {
          if (member.type !== "user" || !member.userId) continue;
          const viewerReactions = yield* repo.summarizeReactions(sql, body.id, userActor(member.userId));
          hub.publishToUsers(sc.workspaceId, [member.userId], { type: "reaction", channelId: row.channel_id, messageId: body.id, reactions: viewerReactions });
        }
        return { reactions };
      }),
    ),

  "messages.action": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(ActionClickInput, input);
        const sql = yield* PluginDatabase;
        const message = yield* requireMessageAccess(sc, userActor(userId), body.id);
        if (message.author_type !== "bot" || !message.bot_id) return yield* badRequest("message_is_not_interactive");
        const raw = typeof message.blocks === "string" ? JSON.parse(message.blocks) : message.blocks;
        const blocks = Array.isArray(raw) ? (raw as MessageBlock[]) : [];
        const button = blocks
          .filter((b) => b.type === "actions")
          .flatMap((b) => (b.type === "actions" ? b.elements : []))
          .find((b) => b.actionId === body.actionId);
        if (!button) return yield* notFound("action");
        if (button.style?.disabled) return yield* fail("action_disabled", "action_disabled");
        const click = yield* repo.createMessageAction(sql, {
          workspaceId: sc.workspaceId,
          messageId: message.id,
          channelId: message.channel_id,
          botId: message.bot_id,
          actionId: body.actionId,
          value: body.value ?? button.value ?? null,
          userId,
        });
        // Runtime bots get the click through their durable outbox (and the inbox row is acknowledged on delivery).
        yield* onAction(sql, sc.workspaceId, message, { id: click.id, actionId: body.actionId, value: click.value }).pipe(Effect.catchAll(() => Effect.void));
        return click;
      }),
    ),

  "messages.pin": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const row = yield* requireMessageAccess(sc, actor, body.id);
        const pinned = yield* repo.togglePin(sql, sc.workspaceId, row.channel_id, body.id, actor);
        yield* hub.publishToChannel(sc.workspaceId, row.channel_id, { type: "pin", channelId: row.channel_id, messageId: body.id, pinned });
        return { pinned };
      }),
    ),

  "messages.save": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(IdInput, input);
        yield* requireMessageAccess(sc, userActor(userId), body.id);
        const saved = yield* repo.toggleSaved(yield* PluginDatabase, sc.workspaceId, body.id, userId);
        return { saved };
      }),
    ),

  "messages.read": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(ReadInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        yield* requireChannelAccess(sc, userActor(userId), body.id);
        const messageId = body.messageId ?? null;
        yield* repo.markRead(sql, sc.workspaceId, body.id, userId, messageId);
        yield* hub.publishToChannel(sc.workspaceId, body.id, { type: "read", channelId: body.id, userId, messageId });
        return ok;
      }),
    ),

  // --- pins / saved / drafts ------------------------------------------------------

  "pins.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        yield* requireChannelAccess(sc, actor, body.id);
        return yield* repo.listPins(yield* PluginDatabase, sc.workspaceId, body.id, actor);
      }),
    ),

  "saved.list": () =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        return yield* repo.listSaved(yield* PluginDatabase, sc.workspaceId, userActor(userId));
      }),
    ),

  "drafts.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(Schema.Struct({ channelId: Schema.String }), input);
        yield* requireChannelAccess(sc, userActor(userId), body.channelId);
        const draft = yield* repo.getDraft(yield* PluginDatabase, body.channelId, userId);
        return { text: draft?.text ?? "" };
      }),
    ),

  "drafts.save": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(DraftInput, input);
        const channel = yield* requireChannelAccess(sc, userActor(userId), body.channelId);
        yield* requireWritable(channel);
        yield* repo.saveDraft(yield* PluginDatabase, sc.workspaceId, body.channelId, userId, body.text ?? "");
        return ok;
      }),
    ),

  // --- assets ----------------------------------------------------------------------

  "assets.upload": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(AssetUploadInput, input);
        const sql = yield* PluginDatabase;
        const client = yield* PluginClient;
        const channel = yield* requireChannelAccess(sc, actor, body.channelId);
        yield* requireWritable(channel);
        const buffer = Buffer.from(body.dataBase64, "base64");
        const assetId = crypto.randomUUID();
        const filename = body.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "file";
        const key = `${sc.workspaceId}/${body.channelId}/${assetId}-${filename}`;
        yield* client.storage.put(key, new Uint8Array(buffer), body.contentType ?? "application/octet-stream");
        return yield* repo.createAsset(sql, {
          workspaceId: sc.workspaceId,
          channelId: body.channelId,
          uploader: `${actor.type}:${actor.id}`,
          filename: body.filename,
          contentType: body.contentType ?? null,
          size: buffer.length,
          storageKey: key,
        });
      }),
    ),

  "assets.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const client = yield* PluginClient;
        const asset = yield* repo.getAsset(sql, sc.workspaceId, body.id);
        if (!asset) return yield* notFound("asset");
        if (asset.channel_id && !(yield* repo.isMember(sql, asset.channel_id, actor))) return yield* forbidden("not_a_member");
        const { content } = yield* client.storage.get(asset.storage_key);
        return {
          id: asset.id,
          filename: asset.filename,
          contentType: asset.content_type ?? "application/octet-stream",
          size: asset.size,
          dataBase64: Buffer.from(content).toString("base64"),
        };
      }),
    ),

  "assets.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(Schema.Struct({ channelId: Schema.String }), input);
        yield* requireChannelAccess(sc, actor, body.channelId);
        return yield* repo.listAssets(yield* PluginDatabase, sc.workspaceId, body.channelId);
      }),
    ),

  // --- bots (agent participation) --------------------------------------------------

  "bots.list": () =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        return yield* repo.listBots(yield* PluginDatabase, sc.workspaceId);
      }),
    ),

  "bots.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        yield* requireSession(sc);
        const body = yield* decode(CreateBotInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const existing = yield* repo.findBotByName(sql, sc.workspaceId, body.name.trim());
        if (existing) return yield* fail("bot_exists", "bot_exists");
        const bot = yield* repo.createBot(sql, sc.workspaceId, {
          name: body.name.trim(),
          kind: body.kind,
          avatarEmoji: body.avatarEmoji ?? null,
          description: body.description ?? null,
        });
        // Auto-join every public channel so the bot can post + be mentioned from day one.
        const channels = yield* sql<repo.ChannelRow>`select * from channel where workspace_id = ${sc.workspaceId} and kind = 'channel'`;
        for (const channel of channels) {
          const botActorRef = botActor(bot.id);
          if (!(yield* repo.isMember(sql, channel.id, botActorRef))) yield* repo.joinChannel(sql, sc.workspaceId, channel.id, botActorRef);
          const row = yield* repo.getChannel(sql, sc.workspaceId, channel.id);
          if (row) {
            const hydrated = yield* repo.hydrateChannel(sql, sc.workspaceId, row, sc.userId ?? "");
            yield* hub.publishToChannel(sc.workspaceId, channel.id, { type: "channel_updated", channel: hydrated });
          }
        }
        return bot;
      }),
    ),

  "bots.postAs": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        yield* requireSession(sc);
        const body = yield* decode(BotPostAsInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const bot = yield* sql<repo.BotRow>`select * from bot where workspace_id = ${sc.workspaceId} and id = ${body.botId}`.pipe(
          Effect.map((rows) => rows[0]),
        );
        if (!bot) return yield* notFound("bot");
        const actor = botActor(bot.id);
        const channel = yield* requireChannelAccess(sc, actor, body.channelId);
        yield* requireWritable(channel);
        if (!(yield* repo.isMember(sql, body.channelId, actor))) yield* repo.joinChannel(sql, sc.workspaceId, body.channelId, actor);
        const parsed = yield* parseBlocksOrText(body);
        const mentions = yield* mentionUserIds(sc, body.channelId, parsed.text, parsed.blocks);
        const result = yield* repo.postMessage(
          sql,
          {
            workspaceId: sc.workspaceId,
            channelId: body.channelId,
            author: actor,
            text: parsed.text,
            blocks: parsed.blocks,
            replyToId: body.replyToId ?? null,
          },
          mentions,
        );
        if ("error" in result) return yield* badRequest((result as { error: string }).error);
        yield* hub.publishPosted(sc.workspaceId, result);
        return result.message;
      }),
    ),

  "bots.post": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        if (sc.kind !== "apiKey") return yield* forbidden("bot_api_key_required");
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(BotPostInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        let channelId = body.channelId ?? null;
        if (!channelId && body.channelName) {
          const ch = yield* sql<{ id: string }>`select id from channel where workspace_id = ${sc.workspaceId} and name = ${body.channelName}`;
          channelId = ch[0]?.id ?? null;
        }
        if (!channelId) return yield* badRequest("channel_required");
        const channel = yield* repo.getChannel(sql, sc.workspaceId, channelId);
        if (!channel) return yield* notFound("channel");
        yield* requireWritable(channel);
        if (!(yield* repo.isMember(sql, channelId, actor))) yield* repo.joinChannel(sql, sc.workspaceId, channelId, actor);
        const parsed = yield* parseBlocksOrText(body);
        const mentions = yield* mentionUserIds(sc, channelId, parsed.text, parsed.blocks);
        const result = yield* repo.postMessage(
          sql,
          { workspaceId: sc.workspaceId, channelId, author: actor, text: parsed.text, blocks: parsed.blocks, replyToId: body.replyToId ?? null },
          mentions,
        );
        if ("error" in result) return yield* badRequest((result as { error: string }).error);
        yield* hub.publishPosted(sc.workspaceId, result);
        return result.message;
      }),
    ),

  "bots.actions": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        if (sc.kind !== "apiKey") return yield* forbidden("bot_api_key_required");
        const { botId } = yield* requireActor(sc);
        const body = yield* decode(ListActionsInput, input ?? {});
        return {
          actions: yield* repo.listMessageActions(yield* PluginDatabase, sc.workspaceId, botId!, body.includeAcknowledged ?? false),
        };
      }),
    ),

  "bots.ack": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        if (sc.kind !== "apiKey") return yield* forbidden("bot_api_key_required");
        const { botId } = yield* requireActor(sc);
        const body = yield* decode(IdInput, input);
        const acknowledged = yield* repo.acknowledgeMessageAction(yield* PluginDatabase, sc.workspaceId, botId!, body.id);
        if (!acknowledged) return yield* notFound("action");
        return ok;
      }),
    ),

  // --- conversation lists -----------------------------------------------------------

  "lists.list": () =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        return yield* repo.listConversationLists(yield* PluginDatabase, sc.workspaceId, sc.spaceIds, userId);
      }),
    ),

  "lists.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(CreateListInput, input);
        const spaceId = body.spaceId ?? null;
        if (!allowsSpace(sc, spaceId)) return yield* forbidden("space_not_accessible");
        return yield* repo.createConversationList(yield* PluginDatabase, { workspaceId: sc.workspaceId, spaceId, name: body.name.trim(), createdBy: userId });
      }),
    ),

  "lists.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        yield* requireSession(sc);
        const body = yield* decode(UpdateListInput, input);
        const sql = yield* PluginDatabase;
        const current = yield* repo.getConversationList(sql, sc.workspaceId, body.id);
        if (!current) return yield* notFound("list");
        if (!allowsSpace(sc, current.space_id)) return yield* forbidden("space_not_accessible");
        if (body.spaceId !== undefined && !allowsSpace(sc, body.spaceId)) return yield* forbidden("space_not_accessible");
        yield* repo.updateConversationList(sql, sc.workspaceId, body.id, {
          name: body.name?.trim() ? body.name.trim() : undefined,
          spaceId: body.spaceId,
          position: body.position,
        });
        return ok;
      }),
    ),

  "lists.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        yield* requireSession(sc);
        const body = yield* decode(IdInput, input);
        const result = yield* repo.deleteConversationList(yield* PluginDatabase, sc.workspaceId, body.id);
        if (result === "not_found") return yield* notFound("list");
        if (result === "default") return yield* fail("default_list_cannot_be_deleted", "default_list_cannot_be_deleted");
        if (result === "not_empty") return yield* fail("list_not_empty", "Move or delete its conversations first.");
        return ok;
      }),
    ),

  "lists.conversations": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const list = yield* repo.getConversationList(sql, sc.workspaceId, body.id);
        if (!list) return yield* notFound("list");
        if (!allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
        return yield* repo.listChannels(sql, sc.workspaceId, userId, body.id);
      }),
    ),

  "lists.createConversation": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const userId = yield* requireSession(sc);
        const body = yield* decode(CreateConversationInput, input);
        const sql = yield* PluginDatabase;
        const list = yield* repo.getConversationList(sql, sc.workspaceId, body.listId);
        if (!list) return yield* notFound("list");
        if (!allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
        return yield* repo.createChannel(sql, {
          workspaceId: sc.workspaceId,
          listId: body.listId,
          kind: body.kind === "dm" ? "dm" : "channel",
          name: body.name.trim(),
          topic: body.topic ?? null,
          isReadOnly: body.isReadOnly === true,
          sourceProvider: body.sourceProvider ?? null,
          sourceExternalId: body.sourceExternalId ?? null,
          sourceUrl: body.sourceUrl ?? null,
          avatarUrl: body.avatarUrl ?? null,
          creator: userActor(userId),
          members: [],
        });
      }),
    ),

  "conversations.import": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(ImportMessagesInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const conversation = yield* repo.getChannel(sql, sc.workspaceId, body.conversationId);
        if (!conversation) return yield* notFound("conversation");
        if (!conversation.is_read_only) return yield* fail("conversation_is_writable", "conversation_is_writable");
        const list = conversation.list_id ? yield* repo.getConversationList(sql, sc.workspaceId, conversation.list_id) : null;
        if (list && !allowsSpace(sc, list.space_id)) return yield* forbidden("space_not_accessible");
        const result = yield* repo.importConversationMessages(sql, {
          workspaceId: sc.workspaceId,
          channelId: body.conversationId,
          messages: body.messages.map((m) => ({
            externalId: m.externalId,
            senderName: m.senderName,
            senderAvatarUrl: m.senderAvatarUrl ?? null,
            text: m.text,
            sourceUrl: m.sourceUrl ?? null,
            sentAt: m.sentAt ?? new Date().toISOString(),
          })),
        });
        const row = yield* repo.getChannel(sql, sc.workspaceId, body.conversationId);
        if (row) {
          const hydrated = yield* repo.hydrateChannel(sql, sc.workspaceId, row, sc.userId ?? "");
          yield* hub.publishToChannel(sc.workspaceId, body.conversationId, { type: "channel_updated", channel: hydrated });
        }
        return result;
      }),
    ),

  // --- runtime bots (bridge-only; see runtime.ts) --------------------------------------
  ...runtimeHandlers,

  // --- search -----------------------------------------------------------------------

  "search.messages": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const sc = yield* scope;
        const { actor } = yield* requireActor(sc);
        const body = yield* decode(SearchInput, input);
        const messages = yield* repo.searchMessages(yield* PluginDatabase, sc.workspaceId, body.q.trim(), actor, sc.spaceIds, Math.min(body.limit ?? 25, 50));
        return {
          results: messages.map((m) => ({
            id: m.id,
            title: m.authorName,
            snippet: m.text.slice(0, 200),
            url: `/toodle/channel/${m.channelId}?message=${m.id}`,
            channelId: m.channelId,
            createdAt: m.createdAt,
          })),
        };
      }),
    ),
};

// zod still used for the block wire contract (shared/blocks.ts) — keep the import used.
export { z };
