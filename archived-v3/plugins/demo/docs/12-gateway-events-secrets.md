# HTTP gateway, event bus, and secure store

Three host features beyond the core RPC/bridge surface. All are opt-in per plugin via `plugin.json`.

## 1. HTTP gateway (`http.routes`)

Plugins have no public HTTP surface of their own. To expose an API (OpenAI-compatible endpoints, webhooks-with-keys, file
uploads) declare routes; the console serves them at `/apps/<plugin-id>/<path>`:

```json
"http": { "routes": [
  { "method": "GET",  "path": "/v1/models", "rpc": "models.openai" },
  { "method": "POST", "path": "/v1/chat/completions", "maxBodyBytes": 33554432 }
] }
```

- **Authentication** is a workspace API key (Administration → API keys), sent as `Authorization: Bearer twodb_sk_…` or `x-api-key`.
  Console sessions/cookies are not accepted. Keys are stored as SHA-256 only, shown once, revocable, optionally narrowed to Spaces and plugins.
- **Identity**: the key becomes a host-signed `automation` invocation (`userId: null`, the key's workspace and Space filter). Plugins read it
  from `CurrentInvocation` exactly as for browser calls — never from headers or payload.
- **`rpc` routes** map query string (GET/DELETE) or JSON body to that plugin method and return its JSON. Add `"response": "envelope"` when the
  method returns `{ status, contentType, body }` to be written verbatim (proxying provider responses).
- **Routes without `rpc`** are _streamed, unbuffered and binary-safe_ to the plugin's private socket; implement them with
  `runPlugin({ http(request, response, { invocation, path, query, run }) })`. Use this for SSE and multipart. The request body is a raw
  `IncomingMessage`; client disconnects close the response, so abort upstream work on `response.once("close")`.
- Only declared routes exist. Credential headers/cookies are stripped before reaching the plugin; undeclared paths are 404 even for a valid key.
- Body caps: `maxBodyBytes` per route (default 10 MiB, max 100 MiB), enforced while streaming.

## 2. Event bus (`events.publish`, `events.receive`)

Multicast, workspace-scoped, asynchronous, at-most-once.

- Publish: request `events.publish`, list the topic in `permissions.publishes`, call `PluginClient.events.publish(topic, payload)`
  (topics are dotted lowercase, payload ≤ 64 KiB JSON).
- Subscribe: list the topic or a `prefix.*` in `permissions.subscribes` and export an `events.receive` handler; the payload is a
  `PluginEvent` `{ id, topic, sourcePluginId, workspaceId, at, payload }` delivered under a `system` invocation for the event's workspace.
- The publisher never receives its own events; one failing subscriber doesn't affect others. Use tables for anything that must not be lost.

## 3. Secure store and host encryption

Keys live in twodb-console (`keyring_key` wrapped by `TWODB_KEYRING_SECRET`, falling back to `AUTH_SECRET`; per-key-version AES-256-GCM).
Request `secrets.plugin` (and `secrets.workspace` for per-workspace secrets).

- `PluginClient.secrets.{get,set,ensure,delete}` — plugin-scoped secrets, **no invocation needed**, so they work at boot and in background jobs.
  `ensure(name, bytes)` generates a random value on first use and is race-safe.
- `PluginClient.secrets.workspace.{get,set,delete}` — scoped to the invoking workspace.
- `PluginClient.crypto.{encrypt,decrypt}(…, context)` — envelope encryption for data you keep in your own database; ciphertext is bound to your
  plugin and `context`. `decrypt` returns `current: false` after a rotation — re-encrypt then.
- Rotation: `POST /api/admin/keyring/rotate` adds a key version and migrates stored secrets; reads lazily upgrade stragglers. Re-keying the
  master secret itself is `Keyring.rewrapKeys(db, old, new)` (run before changing `TWODB_KEYRING_SECRET`).
- Plugins never see key material, and one plugin cannot read another's secrets or decrypt its ciphertext.
