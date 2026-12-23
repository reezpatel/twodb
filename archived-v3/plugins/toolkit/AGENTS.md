# Toolkit (plugin)

Central host for external MCP servers, API connectors, and the whole TwoDB plugin surface as
agent tools. Migrated from `apps/toolkit` to the Effect plugin system (`plugins/*`): same UI,
same behaviour, but an Effect backend that talks to the console and other plugins through the
host capability model instead of the old app/gateway transport.

## Layout

```
src/server/            Effect plugin server (bundled → dist/server.js)
  main.ts              bootstrap, migrations, runtime, poller fiber, raw HTTP (SSE), runPlugin
  handlers.ts          full RPC surface (mcp/instances/tools/queues/twodb/runs)
  repository.ts        Effect SQL (Postgres via plugin Database), secrets via host crypto
  host.ts              ConnectorHost: bridge.invoke + storage presign + host secrets (promise↔Effect boundary)
  hub.ts               BroadcastHub: broadcast log + host event bus + durable queues + SSE subscribers
  poller.ts            15s Effect fiber; per-template intervals, self-signed background invocations
  twodb-catalog.ts     fixed TwoDB tool catalog from installed plugin manifests (console registry bridge)
  twodb-tools.ts       deriveTools/buildCall/isAllowed over plugin RPC surface
  connectors/          code-owned templates (plane, ai-runner, doc-converter, chrome-host)
src/ui/                console microfrontend (bundled → dist/ui.js + dist/ui.css)
```

## Backend: what changed vs apps/toolkit

- **Effect SQL** (`@effect/sql-pg`) instead of Kysely; `ToolkitRepository` service, Effect
  `Migrator` instead of `applySchema`. Tables identical (`mcp_server`, `connector_instance`,
  `event_queue`, `event_queue_item`, `broadcast`, `connector_state`, `twodb_tool_access`).
- **Secrets**: connector secret fields are AES-GCM encrypted by the **host** (`PluginClient.crypto`)
  instead of a local key.
- **Cross-app**: `callApp(app, path)` → `host.bridge(target, method)` over `bridge.invoke`
  (delegation-gated). `chrome-host`/`ai-runner`/`doc-converter` reach Dispatch runners this way.
  `chrome-host` resolves the runner's typed Browser MCP catalog into `<instance>_browser_*` tools
  (for example `browser_goto`, `browser_click`, `browser_snapshot`, and compound `browser_tab_*` /
  `browser_get_*` operations). The old free-form `<instance>_browser` command is not exposed.
- **Storage presign**: `/registry/s3/presign` → `PluginClient.storage.presignGet/Put` (plugin-scoped
  keyspace), used by the ai-runner pipeline runs.
- **Recording storage**: Console `storage.recordingIssue`/`storage.recordingRevoke` → per-instance
  SigV4 S3 endpoint/credentials for Attendee. Scoped prefix under Toolkit storage, streaming multipart,
  range/presigned GET, revocation without exposing master bucket credentials; see `docs/attendee.md`.
- **Broadcasts**: pg_notify + `core-async` → the console **event bus** (`events.publish` on
  `toolkit.connector.event`, durable queues unchanged) + in-process SSE via `BroadcastHub`.
- **Poller**: `setInterval` → an Effect fiber; background ticks use a plugin-signed invocation
  (`issuePluginInvocation`, bootstrap key) the console verifies + re-binds as caller plugin/toolkit.
- **Identity**: `x-twodb-*` forwarded headers → the verified `CurrentInvocation` (workspace/actor)
  the console signs. The UI runs through `context.call` RPCs, never fetch/cookies.
- **TwoDB tools**: the catalog is every installed plugin's **declared `rpc` surface** (not just
  HTTP-routed methods), derived live from installed manifests via the console `registry.installed`
  bridge. Params come from `rpc.input` → matching route OpenAPI → `rpc.example`. Methods are invoked
  through `bridge.invoke`, so a target plugin only needs `bridge.receive` + a toolkit delegation
  (declared `["*"]` for dispatch/two-router/keypad) + a workspace `delegated_grant`.

## RPC surface (all in plugin.json `http.routes` too)

`mcp.*`, `templates.*`, `instances.*`, `tools.list`/`tools.invoke`, `agents.list` (bridged from
decode), `events.list`, `queues.*`, `twodb.*` (catalog + access allow-lists + agent invoke),
`runs.uploadUrl` (pipeline output presigns). Raw routes: `GET /healthz`, `GET /events/stream` (SSE).

## Build / test

- `pnpm build` → esbuild server+ui bundles + `tsc --noEmit`
- `pnpm test` → node:test suites (connectors + runs)
- Local dev: add `plugins/toolkit` to `PRE_INSTALL_PLUGIN` in the v3 stack; the watch rebuilds and
  hot-reloads it.
