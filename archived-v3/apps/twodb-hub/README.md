# TwoDB Hub

Rust/Axum backend and React/Blocks frontend for workbench-scoped application data. The Hub control plane uses **bundled SQLite** (`rusqlite`). Application resources use **Turso** local SQL with an optional authenticated sync proxy.

## Current scope

This is the initial implementation slice, not the full CRPD:

- User-owned workbench creation with immutable random ID.
- Multiple named, independently revocable full-access API keys per workbench. Plaintext is shown once; only keyed hashes are stored.
- Outbound OpenID Connect provider for other applications, with authorization code + mandatory S256 PKCE, exact redirect URIs, RS256 ID tokens, JWKS/discovery, userinfo, refresh-token rotation and explicit workbench grants.
- API-key rotation with configurable old-key overlap.
- Application resource registration and names `twodb-${workbench-id}-${resource}.db`.
- Per-workbench database-count and storage/quota metadata.
- Versioned JSON RPC at `POST /api/rpc/v1`.
- Authenticated event WebSocket at `GET /api/ws/v1` using short-lived single-use tickets.
- Authenticated Turso proxy routes under `/api/v1/sync/databases/`.
- React application served from the Rust server; release builds embed `web/dist` into the executable.
- Persistent SQLite control-plane DB, health endpoints, security headers and structured logs.

Not yet complete: production passkey/multi-user flows, full physical database quota enforcement, resource tombstone/deletion execution, S3 proxy/presign/multipart/COPY and bundled Turso sidecar supervision. The current login is explicitly **development bootstrap authentication** using `HUB_ADMIN_PASSWORD`; do not expose it directly to an untrusted network. No plaintext API key is stored.

## Development

Requirements: Rust 1.89+ (the container uses Rust 1.99), Node 22+, pnpm 11.11+.

```sh
pnpm install
pnpm --filter @twodb/hub-web build
HUB_ADMIN_EMAIL=admin@localhost \
HUB_ADMIN_PASSWORD='development-password-change-me' \
HUB_KEY_SECRET='hex:000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f' \
cargo run --manifest-path apps/twodb-hub/Cargo.toml
```

Open `http://localhost:6531`. The default SQLite path is `apps/twodb-hub/data/hub.sqlite3` when run from that directory. The development key above is only an example, never a deployment secret.

For the Vite development server, use `pnpm --filter @twodb/hub-web dev`; it proxies `/api/` including WebSockets to `127.0.0.1:6531`.

## API

Every API route starts with `/api/`.

- `GET /api/health/live`, `GET /api/health/ready`
- `POST /api/rpc/v1` with `{id, method, params, idempotencyKey}`
- `GET /api/ws/v1?ticket=<single-use-ticket>`
- `POST /api/v1/sync/databases/:internalName/v2/pipeline`
- `POST /api/v1/sync/databases/:internalName/pull-updates`

Application requests use `Authorization: Bearer twodb_wb_...` or `X-API-Key`. The key is workbench-wide. Hub checks its database before allowing resource or sync access. The workbench owner/member passkey flow described in the CRPD is a later milestone.

Initial RPC methods: `system.status`, `auth.login`, `auth.session.get`, `auth.logout`, `workbenches.list/create/get/update/quotas.set/usage.get/key.rotate`, `workbenches.keys.list/create/revoke`, `oidc.clients.list/get/create/secret.rotate/delete`, `oidc.grants.list/revoke`, `resources.list/create/delete`, `events.ticket.create` and `events.replay`.

Create a workbench with `workbenches.create` and `{displayName}`; the owner is always the signed-in user. Create credentials separately with `workbenches.keys.create` and `{workbenchId, name}`. The returned `apiKey` is shown only once. List safe key metadata with `workbenches.keys.list` and revoke one key using `workbenches.keys.revoke` with `{workbenchId, keyId}`. `workbenches.key.rotate` is the compatibility replacement operation; it accepts an optional `keyId`, `name` and `overlapSeconds` (0–86400). Replacement and old-key expiry are transactional. Existing v1 keys retain their original plaintext values after migration.

Browser management calls require the Hub origin and the `x-hub-csrf` header matching the `hub_csrf` cookie issued at login. API-key/OIDC bearer calls do not use the browser session or CSRF cookie.

## OIDC for other applications

Hub is an **OIDC provider**. Register an application under **Applications**, configure its exact redirect URI, and use discovery at:

```text
${HUB_PUBLIC_URL}/api/.well-known/openid-configuration
```

The authorization endpoint is `GET /api/oidc/authorize`. Use `response_type=code`, `scope=openid profile email workbench`, `code_challenge_method=S256`, a random 43–128 character PKCE verifier, `state`, and a nonce. The signed-in user selects one workbench and approves it. Hub redirects only to a registered URI with a five-minute, single-use authorization code and the original state.

Exchange the code at `POST /api/oidc/token` using `application/x-www-form-urlencoded`:

```text
grant_type=authorization_code
client_id=twodb_app_...
code=hub_code_...
redirect_uri=https://app.example/auth/callback
code_verifier=<original-verifier>
```

A public client uses PKCE without a secret. A confidential server client also supplies `client_secret`, either in the form or with standard HTTP Basic `client_id:client_secret` authentication. The response includes a one-hour opaque access token, a rotating 30-day refresh token and an RS256 ID token. Validate the ID token through `/api/oidc/jwks.json`, enforcing issuer, audience, expiry, algorithm, `kid` and nonce. The ID token contains `sub`, unverified `email`, `email_verified: false`, `at_hash` and a `twodb:workbench` object.

`GET /api/oidc/userinfo` with `Authorization: Bearer hub_at_...` returns the same identity/workbench grant. The access token also works as `Bearer` on workbench-scoped Hub RPC and sync endpoints. It cannot create/revoke API keys or administer OIDC clients. Membership, client, grant or token revocation is checked on each request. Refresh tokens rotate on use; replay revokes the application grant and its tokens.

Example initial redirect (URL-encode every value):

```text
/api/oidc/authorize?response_type=code&client_id=twodb_app_...&redirect_uri=https%3A%2F%2Fapp.example%2Fauth%2Fcallback&scope=openid%20profile%20email%20workbench&state=<random-state>&nonce=<random-nonce>&code_challenge=<BASE64URL-SHA256-verifier>&code_challenge_method=S256
```

The RSA signing key is generated once and persisted in the Hub control-plane database. Back up the Hub volume with its signing key and hashed tokens; production secret/KMS integration and passkey-based end-user identity remain future work.

`events.ticket.create` returns a 30-second ticket bound to the workbench. The WebSocket consumes it once. Reconnect obtains another ticket and replays with its last event cursor.

### Turso proxy

Set `HUB_TURSO_UPSTREAM=http://127.0.0.1:6540` to enable resource activation and sync proxying. Point it to a compatible Turso server running multi-database mode. Do not make that upstream publicly reachable. The current slice validates the local Turso database, registers the resource and proxies authenticated push/pull protocol traffic. A pinned sidecar lifecycle and production quota integration remain planned work.

## Docker

```sh
docker build -f apps/twodb-hub/Dockerfile -t twodb-hub:local .
docker run --rm -p 6531:6531 -v twodb-hub-data:/var/lib/twodb-hub \
  -e HUB_ADMIN_EMAIL=admin@localhost \
  -e HUB_ADMIN_PASSWORD='replace-with-a-long-random-bootstrap-password' \
  -e HUB_KEY_SECRET="hex:$(openssl rand -hex 32)" \
  -e HUB_PUBLIC_URL=http://localhost:6531 \
  twodb-hub:local
```

The image builds the React UI first and then compiles it into the Rust binary using `rust-embed`. It has no Node runtime or external SQL database requirement. `/var/lib/twodb-hub` must be persistent. `/api/health/ready` is the container health check.

## Tests

```sh
cargo test --manifest-path apps/twodb-hub/Cargo.toml
pnpm --filter @twodb/hub-web build
pnpm --filter @twodb/blocks test
```

The complete product requirements and remaining milestones are in the Canvas document **TwoDB Hub — CRPD**.
