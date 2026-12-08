# Quickstart: build and run the demo locally

These commands run from the repository root (`/mnt/nvme1/workspace/personal/twodb`). They describe the current local interfaces. Public invocation and readiness both execute the registry Effect. The real console/Postgres/S3/demo integration test is opt-in and has passed in this workspace; browser passkey UX is not covered by it. The demo is a **local trusted reference**, not a production deployment recipe.

## Prerequisites

- Node.js compatible with the demo's Node 22 server target.
- pnpm 11.11.0 (the repository's declared package manager).
- Docker Compose for the supplied local PostgreSQL 17 and RustFS S3-compatible services, or equivalent services you configure yourself.
- A POSIX environment with Unix-domain socket support. The current runtime is not a Windows-named-pipe implementation.

Install workspace dependencies if needed:

```sh
pnpm install
```

This may update the lockfile if your source/dependency state differs; no dependency changes are needed merely to read this guide. In an existing checkout, use the repository's normal frozen-lockfile workflow.

## Console, Blocks Storybook, and Demo plugin

From the repository root, run:

```sh
pnpm run local:v3-stack
```

This builds the protocol, SDK, and Demo plugin, then starts the console backend, its Vite webapp, and Blocks Storybook:

| Service                        | Address                                     |
| ------------------------------ | ------------------------------------------- |
| Webapp / public console origin | `https://divine.local:6522` (`192.168.2.5`) |
| Backend health check           | `http://127.0.0.1:6422/healthz`             |
| Blocks Storybook               | `http://192.168.2.5:6520`                   |
| Persistent console state       | `.twodb-console-v3/`                        |

The command reads the repository `.env`, but overrides the shared app `PORT` and `HOST` for the console. Vite forwards `/api`, `/plugin-assets`, and `/healthz` to the backend. It does not start legacy apps. The signed-out console uses the TwoDB Hub's split-panel passkey screen (`ConsoleSignIn`): shared Blocks theme tokens, the TwoDB brand mark, animated paths with reduced-motion support, and a responsive single-panel mobile layout. Its sign-in/first-registration actions still use the console's isolated Better Auth instance, not the legacy Hub session. The console uses Blocks' `Nav/IconRail` (`IconRail`, `IconRailItem`, and `IconRailSpacer`) for Home, plugin, Notifications, Administration, and a bottom user button. The user button opens a Radix Popover styled with Blocks/Tailwind tokens; it contains named workspace selection (the bootstrap workspace is `Default`), a **Create workspace** dialog with a validated name field, optional PWA installation, and **Sign out**. Creating a workspace transactionally creates its `default` Space and the current user's owner membership, then selects it. There is no separate main header. Sign-out uses Better Auth to invalidate the session and clears private workspace/plugin state from the React UI. Stop the stack with **Ctrl-C**; stopping any child stops the other children too.

The launcher sets `PRE_INSTALL_PLUGIN` to the absolute local `plugins/demo` path by default. The first launch installs **Demo Notes** and provisions its private database/storage resources before the HTTP listener opens; later launches restore the persisted plugin without duplicate installation. Select **Demo Notes** in the IconRail to test its microfrontend and notes API. Set `PRE_INSTALL_PLUGIN` explicitly to override the path or to an empty string to disable automatic preinstall. Postgres and S3 must be ready before launching when Demo is enabled.

The origin and ports can be changed for a particular launch. `TWODB_PASSKEY_RP_ID` optionally overrides the passkey relying-party ID; by default it follows `PASSKEY_RP_ID` from the repository `.env`, then the public hostname:

```sh
TWODB_CONSOLE_URL="https://divine.local:6522" \
TWODB_CONSOLE_PORT="6422" \
TWODB_CONSOLE_WEBAPP_PORT="6522" \
pnpm run local:v3-stack
```

`TWODB_CONSOLE_WORK_DIR` optionally changes the state directory, and `TWODB_STORYBOOK_PORT` changes Storybook's default `6520` port. `TWODB_DEV_AUTH` is deliberately disabled by this launcher; it is a test-only bearer-token API, not a substitute for browser authentication.

**HTTPS and passkeys:** the launcher serves Vite with the existing `.dev-certs/dev.pem` development certificate and keeps the backend on internal HTTP. `divine.local` resolves to `192.168.2.5`; it is a valid WebAuthn relying-party hostname, unlike an IP address. Use **`https://divine.local:6522`** for registration/sign-in. In this v3 development launcher, the IP URL redirects to that hostname because SimpleWebAuthn rejects an IP page when the RP ID differs. If the name does not resolve on another device, add a local DNS/hosts entry for `192.168.2.5`. Import `.dev-certs/rootCA.pem` into the device/browser trust store to remove the self-signed-development-certificate warning; regenerate the local credentials with `tools/dev-certs.sh` when needed. A valid non-default `AUTH_SECRET` is still required; the launcher does not weaken authentication checks or sandboxing.

## 1. Start local PostgreSQL and S3

```sh
pnpm db:up
```

That expands to:

```sh
docker compose -f deploy/docker-compose.db.yaml up -d
```

The relevant defaults are:

| Service                | Default                                       |
| ---------------------- | --------------------------------------------- |
| PostgreSQL             | `postgres://twodb:twodb@localhost:5432/twodb` |
| S3 endpoint            | `http://localhost:9000`                       |
| S3 region / bucket     | `us-east-1` / `twodb`                         |
| S3 access key / secret | `twodb` / `twodb-secret`                      |

The Compose stack includes an initialization container that creates the S3 bucket. Wait for PostgreSQL and S3 health/readiness before starting the console. To inspect or stop the stack:

```sh
pnpm db:ps
pnpm db:logs
# when finished:
pnpm db:down
```

## 2. Build the protocol, SDK, and demo

The demo build type-checks and writes `plugins/demo/dist/server.js` and `dist/ui.js`. Build its workspace dependencies first:

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-demo build
```

The required demo command is specifically:

```sh
pnpm --filter @twodb/plugin-demo build
```

`plugins/demo/plugin.json` points `protocol.entry` at **`./dist/server.js`**. The local installer reads the built entry; it does not compile TypeScript for you. `src/server/main.ts` is only the development source entry. The SDK exports its public server/browser entry modules; the demo does not need to import package-internal paths. Re-run the build after every server/UI source change before reinstalling or restarting.

## 3. Start the console with local preinstall

Set the paths explicitly for a disposable local run:

```sh
cd /mnt/nvme1/workspace/personal/twodb

WORK_DIR="$PWD/.twodb-console-demo" \
POSTGRES_ADMIN_URL="postgres://twodb:twodb@localhost:5432/twodb" \
S3_ENDPOINT="http://localhost:9000" \
S3_REGION="us-east-1" \
S3_BUCKET="twodb" \
S3_ACCESS_KEY_ID="twodb" \
S3_SECRET_ACCESS_KEY="twodb-secret" \
S3_FORCE_PATH_STYLE="true" \
DOMAIN="localhost" \
PORT="6422" \
TWODB_DEV_AUTH="true" \
PRE_INSTALL_PLUGIN="$PWD/plugins/demo" \
pnpm --filter @twodb/twodb-console start
```

The console listens on **port 6422 by default** and prints its URL, normally `http://localhost:6422`. Health check:

```sh
curl --fail http://localhost:6422/healthz
# {"ok":true,"service":"twodb-console","protocol":"v1"}
```

`PRE_INSTALL_PLUGIN` accepts a comma-separated list of local source directories. Each is resolved and started during console boot. Installation happens before the HTTP listener starts; a failed new preinstall is logged and skipped so remaining plugins and the console can start. Configuration or database failures outside plugin installation can still prevent startup. Installed plugins are restored from SQLite on console boot. A matching `PRE_INSTALL_PLUGIN` source is not reinstalled when already registered; changing/rebuilding that source and explicitly installing it again is the current version/reload mechanism.

Use a fresh `WORK_DIR` for an isolated run. Do not delete a work directory while its console/plugins are running. Runtime bootstrap and database connection material live below the work directory; protect it and do not commit it.

### Alternative: development watch command

The console's `dev` script is `tsx watch --env-file=../../.env src/index.ts`. Run it with the same variables, for example by exporting them first:

```sh
export WORK_DIR="$PWD/.twodb-console-demo"
export POSTGRES_ADMIN_URL="postgres://twodb:twodb@localhost:5432/twodb"
export S3_ENDPOINT="http://localhost:9000"
export S3_REGION="us-east-1"
export S3_BUCKET="twodb"
export S3_ACCESS_KEY_ID="twodb"
export S3_SECRET_ACCESS_KEY="twodb-secret"
export S3_FORCE_PATH_STYLE="true"
export DOMAIN="localhost"
export PORT="6422"
export TWODB_DEV_AUTH="true"
export PRE_INSTALL_PLUGIN="$PWD/plugins/demo"
pnpm --filter @twodb/twodb-console dev
```

When a variable is both exported and present in the root `.env`, Node's environment-file behavior determines the resulting value; inspect the effective environment rather than assuming precedence. Avoid putting real secrets in a shared shell history or committed `.env`.

## 4. Seed a local test identity

On exactly `DOMAIN=localhost` with `TWODB_DEV_AUTH=true`, the console exposes:

```sh
curl --fail -X POST http://localhost:6422/api/dev/bootstrap
```

Example response shape:

```json
{
  "userId": "...",
  "workspaceId": "...",
  "spaceId": "...",
  "accessToken": "..."
}
```

The first call transactionally creates/returns a local superadmin, a `Personal` workspace, its owner membership, a default Space, and the corresponding Better Auth user record. The route creates a one-hour local test session and returns its bearer token as `accessToken`, with `cache-control: no-store`. It does not set a browser cookie or exercise passkey UI. Capture the JSON for subsequent commands:

```sh
IDENTITY="$(curl --fail -X POST http://localhost:6422/api/dev/bootstrap)"
WORKSPACE_ID="$(printf '%s' "$IDENTITY" | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).workspaceId')"
SPACE_ID="$(printf '%s' "$IDENTITY" | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).spaceId')"
SESSION_TOKEN="$(printf '%s' "$IDENTITY" | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).accessToken')"
```

**This endpoint is a local test backdoor.** The returned bearer token authorizes HTTP API calls but is not a browser passkey login. Protect it like a session credential, do not log/commit it, and never enable this route on a public deployment. The route requires exact `DOMAIN === "localhost"` plus `TWODB_DEV_AUTH === "true"` (stricter than the broader `*.localhost` URL handling).

## 5. Exercise an authenticated local HTTP call

Use `SESSION_TOKEN` returned by local bootstrap (or a real console session) with:

```sh
curl --fail "http://localhost:6422/api/plugins/demo/notes.list" \
  -X POST \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $SESSION_TOKEN" \
  --data "{\"workspaceId\":\"$WORKSPACE_ID\",\"spaceIds\":[\"$SPACE_ID\"],\"payload\":{}}"
```

Do not assume development bootstrap sets a browser cookie; use its bearer token for local HTTP tests or a real browser session for UI. Success is wrapped:

```json
{ "value": [] }
```

Create a note:

```sh
curl --fail "http://localhost:6422/api/plugins/demo/notes.create" \
  -X POST \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $SESSION_TOKEN" \
  --data "{\"workspaceId\":\"$WORKSPACE_ID\",\"spaceIds\":[\"$SPACE_ID\"],\"payload\":{\"title\":\"First note\",\"body\":\"Hello from the plugin\",\"spaceId\":\"$SPACE_ID\",\"attachmentText\":\"attachment body\"}}"
```

The note stores its `workspaceId` and `spaceId`, writes an optional object, updates user preference `demo.lastspace`, and emits a console notification for the acting user. Refresh the console UI to see the built-in Notes view and notification list.

The browser passkey integration uses `authClient.passkey.addPasskey()` for first-user setup and `authClient.signIn.passkey()` for sign-in. A real Chromium test with a CDP virtual authenticator has verified registration, sign-out/sign-in, rejection of another anonymous bootstrap, dynamic UI loading, note creation, and unmount/remount. Run it with the commands in [Testing and packaging](./08-testing-and-packaging.md). It does not certify physical authenticators, production TLS/reverse-proxy settings, or offline PWA behavior.

## 6. Stop cleanly

Stop the console with `Ctrl-C`/`SIGINT` or `SIGTERM`; it closes Fastify and asks plugin children to terminate. Stop infrastructure separately with `pnpm db:down` if desired. The current supervisor does not provide production-grade recovery or durable plugin orchestration.

## Troubleshooting

| Symptom                                   | Check                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TWODB_PLUGIN_BOOTSTRAP_FILE is required` | Do not run `dist/server.js` as an ordinary standalone app; the console must spawn it with bootstrap.                                                                                                         |
| Missing `plugin.json` or `dist/server.js` | Pass the absolute plugin root to `PRE_INSTALL_PLUGIN` and build first.                                                                                                                                       |
| `active` but plugin is unhealthy          | Readiness waits for socket creation and executes the authenticated health RPC. If a plugin stays `starting`, inspect child logs, migration errors, database connectivity, socket permissions and RPC errors. |
| Plugin readiness times out                | Inspect inherited child stdout/stderr, migration errors, PostgreSQL connectivity, and socket path length/permissions. Readiness wait is 10 seconds.                                                          |
| PostgreSQL role/schema errors             | Verify `POSTGRES_ADMIN_URL`, administrative privileges, existing role/schema ownership, and ID-derived name collisions.                                                                                      |
| Storage errors                            | Verify S3 endpoint, credentials, bucket, path-style setting, CORS for any direct browser presigned request, and expiry.                                                                                      |
| `401 unauthorized` on plugin call         | Supply the local bootstrap response's `accessToken` as a bearer token, or use a real authenticated session. The bootstrap does not set a browser cookie.                                                     |
| Empty result with selected Spaces         | An empty `spaceIds` HTTP array currently becomes `SpaceFilter.all`, not an empty selection. Test the distinction explicitly and do not rely on empty selection as deny-all at the HTTP boundary.             |
| Changed code has no effect                | Build a new release and install it through the admin endpoint. The verified immutable artifact is readiness-checked, cut over, and retained for compatible rollback.                                         |
