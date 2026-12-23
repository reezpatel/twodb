# Demo Notes plugin

`@twodb/plugin-demo` is the reference TwoDB protocol-v1 plugin: Effect handlers, a plugin-owned PostgreSQL schema/migration, small object attachments, preferences, notifications, and an optional browser-view artifact.

**This is an experimental local demo, not a production-ready plugin or security sandbox.** Read the [reusable plugin authoring guide](docs/00-authoring-guide.md) before copying it.

## What it demonstrates

- `notes.list`: workspace and selected-Space filtering.
- `notes.create`: input validation, workspace/Space membership and active-filter checks, SQL insert, optional small text object, user preference, and in-app notification.
- `notes.attachmentLink`: workspace and active-Space ownership lookup followed by a presigned GET response.
- Startup migrations and Effect RPC served by `runPlugin`.
- A `ConsolePluginView` browser module with shell-mediated `context.call`.

The console loads `dist/ui.js` through the authenticated, digest-checked `/plugin-assets/:id/ui.js` route and mounts its `ConsolePluginView`. The Notes list and editor remain a built-in console screen for the demo. `assets/icon.svg` is included. Buffered put/get remain for small objects; `putStream`/`getStream` provide bounded streaming storage. The full HTTP → policy → child-process RPC → Postgres → S3 → notification → restart integration test passes. Passkeys and the browser UI are covered separately by the opt-in real Chromium test.

## Build and run

From repository root:

```sh
pnpm install
pnpm db:up
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-demo build
```

Then start the console on its current default port 6422 with local identity seeding and preinstall:

```sh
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

Health check and local identity seed:

```sh
curl --fail http://localhost:6422/healthz
curl --fail -X POST http://localhost:6422/api/dev/bootstrap
```

The bootstrap response contains `userId`, `workspaceId`, `spaceId`, and a one-hour local test `accessToken`; it also creates the corresponding Better Auth user/session records. Use the token as `Authorization: Bearer ...` for local curl tests. It **does not set a browser cookie or exercise passkey UI**. The webapp uses the real Better Auth passkey client. An opt-in Chromium test with a virtual authenticator covers first-user registration, sign-out/sign-in, closed anonymous re-registration, and dynamic plugin UI mount/unmount/RPC; physical authenticators and production reverse-proxy deployment remain separate checks. Never expose this local test bootstrap publicly. See the [full quickstart](docs/03-quickstart.md) for request examples, environment details, and troubleshooting.

The server entry used by the console is **`plugins/demo/dist/server.js`**. Do not point the manifest at TypeScript source. Build and install a new immutable release for changes; readiness cutover drains the old generation and compatible rollback is available.

## Layout

```text
plugins/demo/
├── plugin.json             # protocol v1 manifest; server entry dist/server.js
├── package.json            # monorepo package; build/test/lint scripts
├── build.mjs               # Node server + browser ESM builds
├── src/
│   ├── domain.ts           # Effect Schema DTOs
│   ├── handlers.ts         # notes methods and host calls
│   ├── migrations.ts       # notes table/index, demo_migrations loader table
│   ├── server/main.ts      # bootstrap + migration + RPC startup
│   └── ui/main.ts          # optional ConsolePluginView artifact source
├── docs/                   # reusable authoring guide and reference
└── AGENTS.md               # implementation rules for maintainers/agents
```

## Current limitations and hardening TODO

The most important constraints are documented in detail in the guide:

- **Signed immutable artifacts and remote sources.** Local directories, exact `npm:<name>@<version>` packages, and `github:<owner>/<repo>@<40-char-commit>` archives are staged into content-addressed read-only directories. Ed25519 detached signatures (`twodb-plugin.signature.json`) and `PLUGIN_REQUIRE_SIGNATURES=true` enforce publisher policy. Release history supports hot readiness cutover, in-flight draining, and schema-compatible rollback. Protocol/SDK packages remain private workspace packages in this checkout.
- **Worker isolation.** External workers use Linux user/mount/network/PID namespaces, a read-only `/plugin` mount, private writable data/tmp/socket mounts, no host network, and CPU/PID/file/V8-heap limits. Internal trusted workers run as the console OS user with an allowlisted environment. Sandbox setup fails closed; this is Linux-specific and not a substitute for a separately hardened container deployment. Host services now rebind the authenticated socket's plugin ID, giving intended source-plugin storage/preference attribution on that path, but real integration covers caller/target denials and forged proof rejection; this is not full process isolation.
- **Tenancy needs domain checks.** The demo validates that a payload Space belongs to the active workspace and that attachments pass the active Space filter. Other plugins must reproduce these checks; host workspace membership alone is insufficient.
- **Delegated bridge policy.** Signed actor/workspace/Space/invocation/trace context is preserved. Source/target capabilities, manifest target/method declarations, depth limits, and audit events are enforced. Trusted internal plugins in the default release set can use their declared connections without another grant; custom and external plugins require workspace-admin grants. Arbitrary delegation is denied.
- **Durable supervision.** Readiness executes an authenticated health RPC; generation-specific sockets, in-flight draining, failed-upgrade preservation, persistent crash counts/quarantine, and explicit recovery are implemented. Configure resource limits and test operational failure modes for your deployment.
- **Streaming storage.** `storage.putStream` uses bounded multipart S3 upload with exact-size enforcement and abort cleanup; `storage.getStream` is scope-bound streaming; `listPage` supports cursors and `list` follows pages. Buffered methods remain available for small objects.
- **UI/PWA/auth claims are limited.** Generic same-origin microfrontend loading and the virtual-authenticator passkey browser test are present; the console includes an installable manifest, real icons, versioned service-worker shell, offline fallback, confirmed updates, and private-data cache bypass. Private workspace data is not cached offline. Notifications here are persisted in-app records, not proof of push/realtime delivery.
- **Integration coverage is opt-in and verified in this workspace.** `/api/dev/bootstrap` returns a local bearer token used by the test. Browser passkey testing remains separate; the opt-in Chromium test also verifies the PWA worker.

## Pinned Effect baseline

| Package                          | Version  |
| -------------------------------- | -------- |
| `effect`                         | `3.22.6` |
| `@effect/rpc`                    | `0.76.2` |
| `@effect/platform`               | `0.97.1` |
| `@effect/sql` / `@effect/sql-pg` | `0.52.1` |
| `@effect/platform-node`          | `0.97.1` |
| `@effect/experimental`           | `0.61.1` |

The protocol package's RPC dependency is declared as `^0.76.2`; the SDK pins the rest of this baseline. Upgrade the protocol, SDK, console, and plugins together rather than mixing Effect RPC/platform/sql versions.

## Guide contents

- [Overview and status](docs/01-overview.md)
- [Architecture and trust boundaries](docs/02-architecture.md)
- [Quickstart](docs/03-quickstart.md)
- [Manifest](docs/04-manifest.md)
- [Effect handlers, SQL/migrations, and tenancy](docs/05-handlers-and-data.md)
- [Storage, preferences, notifications, and bridge security](docs/06-host-services.md)
- [Microfrontend contract and Blocks](docs/07-microfrontend.md)
- [Testing and local/npm/GitHub packaging expectations](docs/08-testing-and-packaging.md)
- [Migration/release checklist](docs/09-migration-checklist.md)
- [API and environment reference](docs/10-reference.md)
