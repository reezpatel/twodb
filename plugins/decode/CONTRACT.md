# Decode plugin (artisan migration) — shared contract

Decode = `apps/artisan` ported to the plugin system. Legacy source is copied read-only at
`src/server/legacy/` (backend) and the UI is copied to `src/ui/` (was `apps/artisan/webapp/src`).
Reference plugins: `plugins/toolkit` (largest, bridge + SSE + poller), `plugins/dispatch` (WS), `plugins/keypad`.
Read `plugins/toolkit/AGENTS.md`, `plugins/keypad/AGENTS.md`, `core/plugin-sdk/src/server.ts`.

## Identity / scoping

Workspace/space/actor come from `CurrentInvocation` only. `ctx.spaceIds` from the console replaces
`/registry/spaces`. Space of a new session = payload `spaceId` if in invocation spaces, else first.

## RPC naming

Every legacy HTTP route becomes one RPC method named in `METHODS.md` (path params + query + body are
merged into ONE flat JSON payload: `{id, ...query, ...body}`; wildcard file path → `path`). Response
JSON shapes are IDENTICAL to the legacy responses (UI relies on them). Errors: `HostError` codes
(`not_found`, `invalid_input`, ...), UI shows `error.message`.

Extra methods (not in METHODS.md):

- `agents.list` (bridge target for toolkit; same as legacy GET /agents but returns `[{id,name,type,description}]` when `{bridge:true}`… simply keep legacy shape).
- `attachments.uploadUrl {sessionId,name,size}` → presigned PUT for the plugin object storage (`uploads/<ws>/<session>/<id>-<name>`), `attachments.finalize {sessionId,key,name}` → sniff/convert (legacy attachment flow) → `UploadedAttachment`.
- `ws.ticket` not needed: browser WS goes through the console `/api/plugin-ws/decode/ws?workspaceId=..&spaceIds=..` (manifest `websocketPaths: ["/ws","/sessions/*/term"]`), authenticated by the signed invocation header (see `plugins/dispatch/src/server/websocket.ts`, `plugins/two-router/src/server/websocket.ts`).

## Browser WebSocket (replaces workspace WS)

Same frames as legacy `ws/hub.ts` + `ws/workspace-ws.ts` (join/leave/send/answer/abort…, server frames
`state`, deltas, `message_done`, `ask_*`, …). Terminal WS `/sessions/<id>/term` is a pass-through to
dispatch (`/runners/<runner>/term` on the dispatch plugin; decode proxies via a host-routed WS or
`bridge` — see backend B notes).

## Cross-plugin

- two-router: models via bridge `models.list`; chat via NEW `completions.start {…CompletionInput, stream:true}` → `{streamId}` and `completions.poll {streamId, after}` → `{chunks:[{seq,data}], done, error?, nextAfter}` (OpenAI SSE chunk strings, long-poll ≤ 20s). Added by worker C. Quotas via `quotas.list`/`quotas.refresh`.
- dispatch: `runners.list`, `exec.run` (≤28s), `calls.start`/`calls.events` (streamed exec, poll), `jobs.*`, `proxy.http`.
- toolkit: `tools.list`, `tools.invoke`, `twodb.*`, `agents.list`; canvas: **Layer plugin** (`boards.create` kind `doc` / `doc.get` / `doc.put` / `boards.delete` via bridge). Decode's `canvas` table is only the reference (owner session/agent → `resource_id` = Layer board id, title); group = `<runner>-<directory>` (directory agents, session-level) or agent id (configured agents, agent-level). `sessions.canvases.list` fetches `doc.get` per row (layer down → markdown '').
- Delegations declared in `plugin.json`: dispatch, two-router, toolkit, layer (`*`). Toolkit's own manifest must gain a delegation `decode` and the old `artisan` bridge target for `agents.list` is renamed `decode`.
- Spaces list for UI: `context.spaceIds`.

## Storage

Postgres schema via `PluginDatabase` (Effect SQL, `Migrator.fromRecord`), tables identical to legacy
`db/schema.ts` (+collab tables are DROPPED: twochat collaborator/headless inbox is out of scope except
`headless-runs` which stays as RPC). Attachments in plugin object storage (`PluginClient.storage`).
No data migration.

## Files

- `src/server/main.ts` bootstrap; `migrations.ts`; `repository.ts`; `handlers.ts` (aggregates `handlers/*.ts`);
  `runtime/` (agent-loop, session-runner, hub, tools, compaction, memory, skills, mcp…); `clients/` (bridge wrappers);
  `websocket.ts`. UI: `src/ui/`.
