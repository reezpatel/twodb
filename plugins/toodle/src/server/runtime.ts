import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase, issuePluginInvocation } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ulid } from "ulid";
import { badRequest, decode, fail, forbidden, notFound, safe } from "./errors.js";
import { Hub } from "./hub.js";
import * as repo from "./repository.js";
import { inList, type SqlClient } from "./fragment.js";
import { collectMentions, blocksToText, messageBlocks, type MessageBlock } from "../shared/blocks.js";
import { botActor } from "../shared/actors.js";
import type { Message } from "../shared/wire.js";

/**
 * Runtime bots: agents owned by ANOTHER plugin (today: decode collaborators) that live in Toodle as bots.
 *
 *  - The owning plugin registers its bot with `runtime.bots.sync` (bridge call; Toodle records `runtime_plugin` = the
 *    authenticated caller, so only that plugin can ever drive or post as the bot).
 *  - Human traffic aimed at the bot (DM / @mention / button click) is written to the durable `runtime_event` outbox in the
 *    same request, then pushed to `<runtime_plugin>` `collab.receive` over the bridge by `deliverDue` (poller in main.ts).
 *    Delivery is at-least-once with backoff and a lease; the receiver dedupes on `eventId`, so a run happens at most once.
 *  - The plugin answers through `runtime.messages.post|edit|hide` (idempotent by message id).
 */

export const RUNTIME_DEBOUNCE_MS = 2_000;
export const WINDOW_SIZE = 50;
const LEASE_SECONDS = 60;
export const MAX_ATTEMPTS = 8;
/** Method on the owning plugin that receives events. Declared in toodle's manifest delegations (per runtime plugin). */
export const RECEIVE_METHOD = "collab.receive";

type Sql = SqlClient;

// --- wire (contract with decode: plugins/decode/src/server/collab/types.ts) ---------------------------

export interface RenderedMessage {
  id: string;
  author: { id: string; type: "user" | "bot"; name: string };
  at: string;
  text: string;
  attachments?: Array<{ kind: string; url?: string; assetId?: string; name?: string; alt?: string }>;
  interactive?: Array<{ kind: string; labels: string[]; state?: string }>;
  actions?: Array<{ by: string; actionId: string; label?: string; value?: string | null; at: string }>;
}

export interface ActionClick {
  messageId: string;
  actionId: string;
  value: string | null;
  userName: string;
  createdAt: string;
}

/** Agent-readable projection of a message (Toodle owns the block shape; the runtime plugin never parses blocks). */
export function renderMessage(m: Message, clicks: ActionClick[]): RenderedMessage {
  const blocks: MessageBlock[] = m.blocks ?? [];
  const attachments: NonNullable<RenderedMessage["attachments"]> = [];
  const interactive: NonNullable<RenderedMessage["interactive"]> = [];
  const labels = new Map<string, string>();
  const mine = clicks.filter((c) => c.messageId === m.id);
  for (const b of blocks) {
    if (b.type === "image") attachments.push({ kind: "image", url: b.url, alt: b.alt ?? b.title });
    else if (b.type === "attachment") attachments.push({ kind: "file", assetId: b.assetId, name: b.filename });
    else if (b.type === "actions") {
      interactive.push({
        kind: "buttons",
        labels: b.elements.map((e) => e.text),
        state: mine.length ? `answered (${mine.length})` : "waiting for an answer",
      });
      for (const e of b.elements) labels.set(e.actionId, e.text);
    }
  }
  return {
    id: m.id,
    author: { id: (m.authorType === "bot" ? m.botId : m.userId) ?? "", type: m.authorType, name: m.authorName },
    at: m.createdAt,
    text: (m.text || blocksToText(blocks)).slice(0, 4000),
    ...(attachments.length ? { attachments } : {}),
    ...(interactive.length ? { interactive } : {}),
    ...(mine.length
      ? { actions: mine.map((c) => ({ by: c.userName, actionId: c.actionId, label: labels.get(c.actionId), value: c.value, at: c.createdAt })) }
      : {}),
  };
}

/** The last WINDOW_SIZE live messages up to and including `upTo` (ms precision: +1ms covers PG's µs timestamps), rendered, plus the channel's participants. */
export const snapshot = (sql: Sql, workspaceId: string, channelId: string, upTo: string | Date) =>
  Effect.gen(function* () {
    const rows = yield* sql<repo.MessageRow>`select * from message where channel_id = ${channelId} and workspace_id = ${workspaceId}
      and rolled_back_at is null and deleted_at is null and created_at < ${new Date(new Date(upTo).getTime() + 1).toISOString()}
      order by created_at desc limit ${WINDOW_SIZE}`;
    const ordered = [...rows].reverse();
    const members = yield* repo.memberPayloads(sql, workspaceId, channelId);
    const hydrated = yield* repo.hydrateMessages(sql, workspaceId, { type: "bot", id: "runtime-snapshot" }, ordered);
    const names = new Map(members.flatMap((m) => (m.userId ? [[m.userId, m.name] as const] : [])));
    const ids = ordered.map((r) => r.id);
    const actionRows = ids.length
      ? yield* sql<repo.MessageActionRow>`select * from message_action where workspace_id = ${workspaceId} and message_id in ${inList(ids)} order by created_at asc`
      : [];
    const clicks: ActionClick[] = actionRows.map((a) => ({
      messageId: a.message_id,
      actionId: a.action_id,
      value: a.value,
      userName: names.get(a.user_id) ?? a.user_id,
      createdAt: new Date(a.created_at).toISOString(),
    }));
    return {
      messages: hydrated.map((m) => renderMessage(m, clicks)),
      participants: members.map((m) => ({ id: (m.type === "bot" ? m.botId : m.userId) ?? m.id, type: m.type, name: m.name })),
    };
  });

// --- outbox -----------------------------------------------------------------------------------------------

export interface RuntimeEventRow {
  id: string;
  workspace_id: string;
  bot_id: string;
  runtime_plugin: string;
  kind: "message" | "action";
  payload: Record<string, unknown> | string;
  message_action_id: string | null;
  state: "pending" | "delivered" | "dead";
  attempts: number;
  last_error: string | null;
}

const asPayload = (row: RuntimeEventRow): Record<string, unknown> =>
  typeof row.payload === "string" ? (JSON.parse(row.payload) as Record<string, unknown>) : row.payload;

/**
 * Queue an event for a runtime bot. Message events debounce: a burst to the same (bot, channel) that has not been
 * attempted yet collapses into ONE event whose snapshot holds all of them (one run, one reply).
 */
export const enqueueEvent = (
  sql: Sql,
  input: { workspaceId: string; bot: repo.BotRow; kind: "message" | "action"; channelId: string; payload: Record<string, unknown>; messageActionId?: string },
) =>
  Effect.gen(function* () {
    const plugin = input.bot.runtime_plugin!;
    if (input.kind === "message") {
      const pending = yield* sql<{ id: string }>`select id from runtime_event where workspace_id = ${input.workspaceId}
        and bot_id = ${input.bot.id} and kind = 'message' and state = 'pending' and attempts = 0
        and payload->>'channelId' = ${input.channelId} limit 1`;
      if (pending[0]) {
        yield* sql`update runtime_event set payload = ${JSON.stringify({ ...input.payload, eventId: pending[0].id })}::jsonb,
          next_attempt_at = now() + ${`${RUNTIME_DEBOUNCE_MS} milliseconds`}::interval where id = ${pending[0].id}`;
        return pending[0].id;
      }
    }
    const id = ulid();
    const delay = input.kind === "message" ? RUNTIME_DEBOUNCE_MS : 0;
    yield* sql`insert into runtime_event (id, workspace_id, bot_id, runtime_plugin, kind, payload, message_action_id, next_attempt_at)
      values (${id}, ${input.workspaceId}, ${input.bot.id}, ${plugin}, ${input.kind}, ${JSON.stringify({ ...input.payload, eventId: id })}::jsonb,
        ${input.messageActionId ?? null}, now() + ${`${delay} milliseconds`}::interval)`;
    return id;
  });

const botsOf = (sql: Sql, workspaceId: string, botIds: string[]) =>
  botIds.length
    ? sql<repo.BotRow>`select * from bot where workspace_id = ${workspaceId} and id in ${inList(botIds)} and runtime_enabled = true and runtime_ref is not null`
    : Effect.succeed([] as repo.BotRow[]);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A person wrote in a channel: DM → every runtime bot member; channel → only @-mentioned runtime bots. */
export const onMessagePosted = (sql: Sql, workspaceId: string, message: Message) =>
  Effect.gen(function* () {
    if (message.authorType !== "user" || message.deletedAt) return;
    const channel = yield* repo.getChannel(sql, workspaceId, message.channelId);
    if (!channel || channel.archived_at || channel.is_read_only) return;
    const members = yield* repo.memberPayloads(sql, workspaceId, message.channelId);
    const bots = yield* botsOf(
      sql,
      workspaceId,
      members.flatMap((m) => (m.type === "bot" && m.botId ? [m.botId] : [])),
    );
    if (!bots.length) return;
    const mentioned = (b: repo.BotRow) =>
      (message.blocks ?? []).some((blk) => blk.type === "rich-text" && blk.elements.some((e) => e.type === "mention" && e.id === b.id)) ||
      new RegExp(`(^|\\s)@${escapeRegExp(b.name)}(\\b|$)`, "i").test(message.text);
    const targets = channel.kind === "dm" ? bots : bots.filter(mentioned);
    if (!targets.length) return;
    const snap = yield* snapshot(sql, workspaceId, message.channelId, message.createdAt);
    for (const bot of targets) {
      yield* enqueueEvent(sql, {
        workspaceId,
        bot,
        kind: "message",
        channelId: message.channelId,
        payload: {
          kind: "message",
          workspaceId,
          botId: bot.id,
          agentId: bot.runtime_ref,
          channelId: message.channelId,
          mode: channel.kind === "dm" ? "direct" : "group",
          trigger: { type: "message", messageId: message.id },
          snapshot: snap.messages,
          participants: snap.participants,
        },
      });
    }
  });

/** A button on a runtime bot's message was clicked (the click itself is already stored in `message_action`). */
export const onAction = (
  sql: Sql,
  workspaceId: string,
  message: { id: string; channel_id: string; bot_id: string | null },
  action: { id: string; actionId: string; value: string | null },
) =>
  Effect.gen(function* () {
    if (!message.bot_id) return;
    const bot = (yield* botsOf(sql, workspaceId, [message.bot_id]))[0];
    if (!bot) return;
    const channel = yield* repo.getChannel(sql, workspaceId, message.channel_id);
    const snap = yield* snapshot(sql, workspaceId, message.channel_id, new Date());
    yield* enqueueEvent(sql, {
      workspaceId,
      bot,
      kind: "action",
      channelId: message.channel_id,
      messageActionId: action.id,
      payload: {
        kind: "action",
        workspaceId,
        botId: bot.id,
        agentId: bot.runtime_ref,
        channelId: message.channel_id,
        mode: channel?.kind === "dm" ? "direct" : "group",
        trigger: { type: "action", messageId: message.id, actionId: action.actionId, value: action.value },
        snapshot: snap.messages,
        participants: snap.participants,
      },
    });
  });

export const backoffSeconds = (attempts: number) => Math.min(300, 2 ** Math.max(0, attempts) * 2);

/**
 * One delivery pass: claim due events (a lease keeps concurrent/crashed passes from double-pushing; redelivery is safe
 * anyway because the receiver dedupes by eventId), push each over the bridge as the plugin, mark delivered / retry / dead.
 */
export const deliverDue = Effect.gen(function* () {
  const sql = yield* PluginDatabase;
  const client = yield* PluginClient;
  const hub = yield* Hub;
  const claimed = yield* sql<RuntimeEventRow>`update runtime_event set attempts = attempts + 1,
      next_attempt_at = now() + ${`${LEASE_SECONDS} seconds`}::interval
    where id in (select id from runtime_event where state = 'pending' and next_attempt_at <= now() order by created_at limit 10 for update skip locked)
    returning *`;
  for (const ev of claimed) {
    const invocation: PluginInvocation = issuePluginInvocation(client.bootstrap, { workspaceId: ev.workspace_id, deadlineMs: 30_000 });
    const result = yield* client
      .bridge(ev.runtime_plugin, RECEIVE_METHOD, asPayload(ev))
      .pipe(Effect.provideService(CurrentInvocation, invocation), Effect.either);
    if (result._tag === "Right") {
      yield* sql`update runtime_event set state = 'delivered', delivered_at = now(), last_error = null where id = ${ev.id}`;
      if (ev.message_action_id) yield* sql`update message_action set acknowledged_at = now() where id = ${ev.message_action_id} and acknowledged_at is null`;
      continue;
    }
    const message = (result.left instanceof HostError ? `${result.left.code}: ${result.left.message}` : String(result.left)).slice(0, 300);
    if (ev.attempts >= MAX_ATTEMPTS) {
      yield* sql`update runtime_event set state = 'dead', last_error = ${message} where id = ${ev.id}`;
      // Tell the person instead of leaving them in silence.
      const channelId = String(asPayload(ev).channelId ?? "");
      const posted = yield* repo
        .postMessage(sql, {
          workspaceId: ev.workspace_id,
          channelId,
          author: botActor(ev.bot_id),
          text: "I couldn't be reached just now, so I never saw your message. Please send it again.",
        })
        .pipe(Effect.catchAll(() => Effect.succeed({ error: "failed" } as const)));
      if (!("error" in posted)) yield* hub.publishPosted(ev.workspace_id, posted).pipe(Effect.provideService(CurrentInvocation, invocation));
    } else {
      yield* sql`update runtime_event set last_error = ${message}, next_attempt_at = now() + ${`${backoffSeconds(ev.attempts)} seconds`}::interval where id = ${ev.id}`;
    }
  }
  return claimed.length;
});

// --- RPC surface for the owning plugin (bridge only) -------------------------------------------------------

class SyncBotInput extends Schema.Class<SyncBotInput>("RuntimeSyncBotInput")({
  agentId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String)),
  avatarEmoji: Schema.optional(Schema.NullOr(Schema.String)),
  enabled: Schema.Boolean,
  deleted: Schema.optional(Schema.Boolean),
}) {}

class PostInput extends Schema.Class<PostInput>("RuntimePostInput")({
  botId: Schema.String,
  channelId: Schema.String,
  id: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
  replyToId: Schema.optional(Schema.NullOr(Schema.String)),
}) {}

class EditInput extends Schema.Class<EditInput>("RuntimeEditInput")({
  botId: Schema.String,
  id: Schema.String,
  text: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
}) {}

class HideInput extends Schema.Class<HideInput>("RuntimeHideInput")({
  botId: Schema.String,
  channelId: Schema.String,
  /** Messages from this one onward (inclusive, by creation time) are hidden. */
  fromMessageId: Schema.String,
}) {}

/** Only an authenticated PLUGIN may call runtime methods: the bridge delegation is the authorization; browsers/API keys never. */
export const requirePlugin = Effect.gen(function* () {
  const invocation = yield* CurrentInvocation;
  if (invocation.caller.kind !== "plugin" || !invocation.caller.pluginId) return yield* forbidden("plugin_caller_required");
  return { pluginId: invocation.caller.pluginId, workspaceId: invocation.actor.workspaceId };
});

/** The bot must be a runtime bot owned by the calling plugin. */
const ownedBot = (sql: Sql, workspaceId: string, pluginId: string, botId: string) =>
  Effect.gen(function* () {
    const rows = yield* sql<repo.BotRow>`select * from bot where workspace_id = ${workspaceId} and id = ${botId}`;
    const bot = rows[0];
    if (!bot) return yield* notFound("bot");
    if (bot.runtime_plugin !== pluginId) return yield* forbidden("bot_not_owned");
    return bot;
  });

const parseContent = (body: { text?: string | undefined; blocks?: readonly unknown[] | null | undefined }) =>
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

/** What collaborators are told about composing messages. Toodle owns this next to the block schema: change a component → update its line here. */
export const COMPOSE_GUIDE = [
  "A reply is markdown text plus optional rich components.",
  "- Prefer plain markdown. Use components only when they make the reply easier to act on.",
  "- Need a decision from the person? Post an `actions` component (up to 5 `button`s, each with a unique actionId and a short text). Their click starts your next run — you cannot wait for it. Set is_completed=false.",
  "- `image`/`attachment` show files (never inline data). `field` shows label/value rows, `code` a snippet, `status` a one-line state, `task-list` a checklist, `callout` a highlighted note.",
  "- Keep it short: a few lines of text, at most a handful of components. Link or attach long output instead of pasting it.",
  "- Interactive components (buttons) mean the task is not finished: do not mark it completed while you are waiting on them.",
  "- Only use component types that appear in the schema; do not invent types (custom HTML is not supported).",
].join("\n");

export const messageFormat = () => {
  const schema = z.toJSONSchema(messageBlocks, { unrepresentable: "any" });
  const version = createHash("sha1").update(JSON.stringify(schema)).update(COMPOSE_GUIDE).digest("hex").slice(0, 12);
  return { version, guide: COMPOSE_GUIDE, schema };
};

export const runtimeHandlers = {
  /** The live message shape + composing guide (agents fetch it on demand instead of hard-coding blocks). */
  "runtime.messages.format": () =>
    safe(
      Effect.gen(function* () {
        yield* requirePlugin;
        return messageFormat();
      }),
    ),

  /** Register / update / disable the Toodle bot that represents an agent of the calling plugin. Idempotent per `agentId`. */
  "runtime.bots.sync": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { pluginId, workspaceId } = yield* requirePlugin;
        const body = yield* decode(SyncBotInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const found =
          yield* sql<repo.BotRow>`select * from bot where workspace_id = ${workspaceId} and runtime_plugin = ${pluginId} and runtime_ref = ${body.agentId}`;
        const enabled = body.enabled && !body.deleted;
        const wanted = body.name.trim() || "collaborator";
        if (found[0]) {
          const clash = wanted !== found[0].name ? yield* repo.findBotByName(sql, workspaceId, wanted) : undefined;
          yield* sql`update bot set name = ${clash ? found[0].name : wanted}, description = ${body.description ?? null},
            avatar_emoji = ${body.avatarEmoji ?? found[0].avatar_emoji ?? null}, runtime_enabled = ${enabled} where id = ${found[0].id}`;
          return { id: found[0].id, created: false, enabled };
        }
        if (body.deleted) return { id: null, created: false, enabled: false };
        const taken = yield* repo.findBotByName(sql, workspaceId, wanted);
        const name = taken ? `${wanted} (${body.agentId.slice(-4)})` : wanted;
        const bot = yield* repo.createBot(sql, workspaceId, {
          name,
          kind: "agent",
          avatarEmoji: body.avatarEmoji ?? null,
          description: body.description ?? null,
        });
        yield* sql`update bot set runtime_plugin = ${pluginId}, runtime_ref = ${body.agentId}, runtime_enabled = ${enabled} where id = ${bot.id}`;
        // Like `bots.create`: join every public channel so it can be @-mentioned from day one.
        const channels = yield* sql<repo.ChannelRow>`select * from channel where workspace_id = ${workspaceId} and kind = 'channel'`;
        for (const channel of channels) {
          yield* repo.joinChannel(sql, workspaceId, channel.id, botActor(bot.id));
          const row = yield* repo.getChannel(sql, workspaceId, channel.id);
          if (row) {
            const hydrated = yield* repo.hydrateChannel(sql, workspaceId, row, "");
            yield* hub.publishToChannel(workspaceId, channel.id, { type: "channel_updated", channel: hydrated });
          }
        }
        return { id: bot.id, created: true, enabled };
      }),
    ),

  /** Post as an owned bot (text or blocks). Idempotent when `id` is given: a retry returns the existing message. */
  "runtime.messages.post": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { pluginId, workspaceId } = yield* requirePlugin;
        const body = yield* decode(PostInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const bot = yield* ownedBot(sql, workspaceId, pluginId, body.botId);
        const actor = botActor(bot.id);
        if (body.id) {
          const existing = yield* repo.getMessage(sql, workspaceId, body.id);
          if (existing) return (yield* repo.hydrateMessages(sql, workspaceId, actor, [existing]))[0]!;
        }
        const channel = yield* repo.getChannel(sql, workspaceId, body.channelId);
        if (!channel) return yield* notFound("channel");
        if (channel.is_read_only) return yield* fail("conversation_read_only", "conversation_read_only");
        const member = yield* repo.isMember(sql, body.channelId, actor);
        if (!member) {
          if (channel.kind === "dm") return yield* forbidden("not_a_member");
          yield* repo.joinChannel(sql, workspaceId, body.channelId, actor);
        }
        const parsed = yield* parseContent(body);
        const mentionIds = new Set<string>();
        for (const m of collectMentions(parsed.blocks ?? [])) if (m.kind === "user") mentionIds.add(m.id);
        const result = yield* repo.postMessage(
          sql,
          { workspaceId, channelId: body.channelId, author: actor, text: parsed.text, blocks: parsed.blocks, replyToId: body.replyToId ?? null, id: body.id },
          [...mentionIds],
        );
        if ("error" in result) return yield* badRequest((result as { error: string }).error);
        yield* hub.publishPosted(workspaceId, result);
        return result.message;
      }),
    ),

  /** Edit a message the owned bot authored (status line updates, removing answered buttons). */
  "runtime.messages.edit": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { pluginId, workspaceId } = yield* requirePlugin;
        const body = yield* decode(EditInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        const bot = yield* ownedBot(sql, workspaceId, pluginId, body.botId);
        const row = yield* repo.getMessage(sql, workspaceId, body.id);
        if (!row) return yield* notFound("message");
        if (row.bot_id !== bot.id) return yield* forbidden("not_author");
        if (row.rolled_back_at || row.deleted_at) return yield* notFound("message");
        const parsed = yield* parseContent(body);
        const fresh = yield* repo.editMessage(sql, workspaceId, body.id, { text: parsed.text, blocks: parsed.blocks });
        const message = (yield* repo.hydrateMessages(sql, workspaceId, botActor(bot.id), [fresh!]))[0]!;
        yield* hub.publishToChannel(workspaceId, message.channelId, { type: "message_edited", channelId: message.channelId, message });
        return message;
      }),
    ),

  /** Rollback: hide (flag, keep) every live message from `fromMessageId` onward in the channel; clients drop them. */
  "runtime.messages.hide": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { pluginId, workspaceId } = yield* requirePlugin;
        const body = yield* decode(HideInput, input);
        const sql = yield* PluginDatabase;
        const hub = yield* Hub;
        yield* ownedBot(sql, workspaceId, pluginId, body.botId);
        if (!(yield* repo.isMember(sql, body.channelId, botActor(body.botId)))) return yield* forbidden("not_a_member");
        const from = yield* repo.getMessage(sql, workspaceId, body.fromMessageId);
        if (!from || from.channel_id !== body.channelId) return yield* notFound("message");
        const hidden = yield* sql<{ id: string }>`update message set rolled_back_at = now()
          where workspace_id = ${workspaceId} and channel_id = ${body.channelId} and rolled_back_at is null and created_at >= ${new Date(from.created_at).toISOString()}
          returning id`;
        const ids = hidden.map((r) => r.id);
        if (ids.length) yield* hub.publishToChannel(workspaceId, body.channelId, { type: "rolled_back", channelId: body.channelId, messageIds: ids });
        return { hidden: ids.length };
      }),
    ),
};
