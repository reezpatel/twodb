# Toodle

Slack-style workspace chat for the TwoDB console — the plugin port of `apps/twochat`, renamed to **Toodle**.

Shape: console plugin (Effect server + React microfrontend), protocol major 1.

## What's in the box

- **Channels & DMs** — group channels are discoverable, DMs are strictly member-private.
- **Messages** — text or composed building-block messages (callouts, actions, code, attachments…), single-level reply threads, edit/delete (author only).
- **Reactions, pins, saved, drafts, read-state** — full Slack-like ergonomics.
- **Realtime** — WebSocket `/ws` (manifest-declared, proxied by the console with a signed invocation): message/edited/deleted, per-viewer reaction summaries, pins, typing, presence, read, channel lifecycle.
- **Conversation lists** — dynamic isolated top-level tabs; each list is workspace-wide or scoped to one Space. `isReadOnly` is a property of a conversation, and `conversations.import` stores source-stable local copies (dedupe by `(conversation, externalId)`).
- **Attachments** — stored in the plugin's object storage (`PluginClient.storage`); upload/download are member-gated.
- **Bots/agents** — first-class participants. Console sessions register bots via `bots.create`; workspace-API-key invocations act as their bound bot (auto-provisioned on first use) and post through `bots.post` (blocks or text, channel by id or name). Button clicks land in a durable inbox (`bots.actions` / `bots.ack`).
- **Notifications** — mentions + DM messages go to the control-plane inbox (`PluginClient.notify`), so offline users get Web Push from the console.

## What was intentionally dropped in the port

- **Collab** (artisan collaborator runs, rollback) — the run engine lives in the **decode** plugin; Toodle only provides the bot/outbox plumbing below ("Runtime bots").
- **Calls** (LiveKit) — no secrets/config plumbing in the plugin protocol yet.
- `/_svc/*` service-token inbox + message-validation endpoints — superseded by the plugin RPC boundary.

No data migration: the plugin owns a fresh `plugin_toodle` schema.

## Development

```bash
pnpm --filter @twodb/plugin-toodle build   # server + UI bundles
pnpm --filter @twodb/plugin-toodle lint    # tsc --noEmit
# integration test against the real console runtime (needs Postgres):
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/toodle-plugin.test.ts
```

## Agent contract (unchanged from the legacy app)

1. Create a workspace API key in TwoDB.
2. `bots.create` registers a bot (or let the key self-bootstrap on first use).
3. Read history with `messages.list`; post with `bots.post` (blocks like the legacy `/bots/webhook`).
4. Poll `bots.actions` for durable button clicks; acknowledge with `bots.ack`.

## Runtime bots (decode collaborators)

An agent owned by another plugin (today: a decode `collaborator`) is a **runtime bot**: a normal `bot` row with `runtime_plugin`/`runtime_ref`.

- **Register** — the owner calls `runtime.bots.sync {agentId,name,description,enabled}` over the bridge (idempotent; the calling plugin becomes the owner and is the only one allowed to post/edit/hide as the bot). New bots auto-join public channels, like `bots.create`.
- **Human → agent** — a DM to the bot, an `@name`/rich-text mention in a channel, or a button click on one of its messages is written to the durable `runtime_event` outbox in the same request. A poller (`deliverDue`, 1s) pushes each event to `<owner>` `collab.receive` over the bridge with a plugin-signed invocation: at-least-once, lease + exponential backoff, `MAX_ATTEMPTS` then `dead` (the person gets a "couldn't be reached" message). Bursts of messages to the same bot in a channel are debounced (2s) into one event whose snapshot holds all of them. The receiver dedupes on `eventId`, so a run starts at most once. A click's `message_action` inbox row is acknowledged on delivery.
- **Agent → human** — `runtime.messages.post` (idempotent by `id`), `runtime.messages.edit` (status line in place), `runtime.messages.hide` (rollback: flags messages from `fromMessageId` on as `rolled_back_at`; clients drop them via the `rolled_back` WS frame), `runtime.messages.format` (live block JSON schema + composing guide).
- Wiring: toodle's manifest declares the delegation `decode: collab.receive` (+ `bridge.invoke`); decode declares `toodle: runtime.*`. As trusted default plugins, both delegations are approved automatically (`delegated_grant` is only needed for custom plugins). The generic `bots.*` / `bots.actions` API-key flow is unchanged.
