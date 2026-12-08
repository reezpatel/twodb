# Two Router plugin

Two Router is the TwoDB Console plugin that replaces the legacy `apps/tworoute` gateway app. It keeps the same
product — multi-provider LLM connections, cached model lists, quota tracking, usage analytics, OpenAI-shaped
completions — as an Effect-based `@twodb/plugin-sdk` worker plus a React/Blocks microfrontend, so other plugins can
compose with it.

It starts fresh: a clean `plugin_two_router` schema and **no data migration**. Connections (and their provider keys)
must be re-added.

## Architecture

- `src/server/main.ts` composes host-provisioned Postgres, the credential cipher, the repository, the quota sweep and the streaming WebSocket.
- `src/server/domain.ts` — Effect Schema input/output contracts. Every method decodes `unknown` input.
- `src/server/repository.ts` — parameterized Effect SQL. Workspace comes **only** from `CurrentInvocation`; the active Space filter is applied in SQL (`all` vs selected vs selected-empty).
- `src/server/handlers.ts` — the RPC surface below. Domain failures are typed `HostError`s with safe messages; provider text is truncated.
- `src/server/providers/`, `lib/` — provider catalog + wire adapters (OpenAI / Anthropic / Responses), models.dev enrichment, quota collectors, OAuth. Ported from the legacy app; DB access was inverted into callbacks so they are pure.
- `src/server/completions.ts` — upstream plumbing for unary + SSE completions (no DB, no invocation).
- `src/server/websocket.ts` — `/completions/stream`: host-authenticated WebSocket for streaming completions (plugin RPC is unary).
- `src/ui/` — the dashboard, connection dialog, model list and detail panel, unchanged in look. Routing, auth, workspace switching, sign-out and PWA now belong to the console, so `react-router`, better-auth and the service worker are gone. Plugin routes: `/two-router` and `/two-router/connections/:name`.

## HTTP API (OpenAI-compatible)

The console's plugin HTTP gateway serves the routes declared in `plugin.json` `http.routes` at
`/apps/two-router/<path>`, authenticated with a **workspace API key** (Administration → API keys; `Authorization: Bearer
twodb_sk_…` or `x-api-key`). The console's **`/openapi`** page generates one combined OpenAPI 3.1 document for all installed plugins,
with plugin filtering and a self-hosted ReDoc viewer; **`/api/openapi.json`** is the complete downloadable document. Point stock clients at it:

```ts
new OpenAI({ apiKey: "twodb_sk_…", baseURL: "https://<console>/apps/two-router/v1" });
```

| Route                                              | Notes                                                                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/chat/completions` (alias `/completions`) | JSON or SSE; model id is `<connection>/<model>` or pass `connectionName`. Aborting the request cancels the upstream call.             |
| `GET /v1/models` (alias `/models`)                 | Aggregated across the key's visible connections.                                                                                      |
| `POST /v1/audio/transcriptions`                    | **multipart, streamed to the provider byte-for-byte** (no base64, no buffering; 100 MB cap). `?connectionName=` picks the connection. |
| `POST /tools/invoke`, `GET /usage`                 | JSON; query params become the payload.                                                                                                |

A key is bound to one workspace, optionally narrowed to Spaces and plugins, acts as an `automation` actor (never as its creator),
and can be revoked instantly. Only declared routes exist; RPC methods are not reachable over HTTP unless a route maps to them.

## Events

Each completion publishes `two-router.completion.recorded` on the console event bus (`connectionId`, `provider`, `model`, `status`,
token counts, `latencyMs`, `toolNames`). Subscribe by adding the topic (or `two-router.*`) to `permissions.subscribes` and handling
`events.receive`. Delivery is async and at-most-once; the usage tables remain the durable record.

## Security notes

- Provider keys and OAuth tokens are encrypted by the **console secure store** (`PluginClient.crypto`): keys live in twodb-console,
  ciphertext is bound to this plugin, and a key rotation (Administration → `POST /api/admin/keyring/rotate`) needs no downtime —
  rows are transparently re-encrypted on read. This plugin holds only ciphertext.
- Attaching a Space requires both the active Space filter to allow it and `spaces.validate` from the host.
- Listings never return keys or config. `usage_log.connection_id` is a soft reference, so usage survives connection deletion (pruned after 400 days).
- The OAuth callback listeners (ports 53692 for Claude Code and 1455 for Codex) bind `127.0.0.1` on the console host; the UI also supports pasting the callback URL.

## RPC surface

`providers.list` · `connections.{list,create,update,delete,test}` · `models.{list,refresh,openai}` ·
`quotas.{list,refresh,refreshAll}` · `usage.{summary,connection}` · `analytics.{summary,calls,tools}` ·
`oauth.{start,poll,complete}` · `tools.log` · `completions.create` · `audio.transcribe` (base64, for bridge callers)

Other plugins call these through the host bridge (`bridge.receive` is declared; a caller also needs `bridge.invoke` and a `delegations` entry). Trusted default-plugin connections are approved automatically; custom plugins need a workspace grant — see `apps/twodb-console/src/security/delegation.ts`. Browser streaming uses the
`/api/plugin-ws/two-router/completions/stream` WebSocket: send one `CompletionInput` JSON frame, read `{type:"chunk",data}` frames
(OpenAI SSE text; a provider error arrives as one `{type:"upstream",status,body}` frame) then `{type:"done"}` or `{type:"error"}`.

## Differences from the legacy app

- No data migration (fresh `plugin_two_router` schema); connections must be re-added.
- `llm.completion.recorded` became the bus topic `two-router.completion.recorded`.
- Quota refresh runs on an in-process timer (`TWO_ROUTER_QUOTA_REFRESH_SEC`, default 300 s, min 30).
- Unary RPC calls are bounded by the host invocation deadline and a 25 s upstream timeout; use the HTTP/SSE route or the stream for long generations.

## Build and test

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-two-router build   # esbuild server+UI, Tailwind → dist/ui.css, tsc
pnpm --filter @twodb/plugin-two-router test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/two-router-plugin.test.ts
```

Install the package directory in the console Administration UI, or `PRE_INSTALL_PLUGIN=/abs/path/to/plugins/two-router`.
