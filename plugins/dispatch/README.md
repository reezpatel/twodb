# Dispatch plugin

Dispatch is a trusted first-party TwoDB Console plugin for workspace runners, remote commands, and durable jobs. It uses an Effect-based `@twodb/plugin-sdk` worker and a React/Blocks microfrontend.

## Architecture

- `src/server/main.ts` composes host-provisioned Postgres, the repository, live runner hub, RPC handlers, and private WebSocket server.
- `src/server/domain.ts` contains Effect Schema input/output contracts. Every public method decodes unknown input and derives workspace identity from `CurrentInvocation`.
- `src/server/repository.ts` owns parameterized Effect SQL. Runner and enrollment credentials are SHA-256 hashed; plaintext keys are returned only at creation.
- `src/server/websocket.ts` implements runner enrollment, execution/job events, and authenticated host terminal/proxy relays.
- `src/ui/main.tsx` exports `ConsolePluginView`. The console owns authentication, workspace selection, history, and the `/dispatch` base route. React, ReactDOM, Blocks, and icons are bundled into one self-contained browser module.
- Job output uses durable cursor-based RPC polling. One-shot runner operations are bounded by the console invocation deadline; use jobs for long-running work.

Dispatch is intentionally host-only: there are no microVM, VM archive, or VM terminal concepts in the plugin. The plugin uses a clean `plugin_dispatch` schema and does not import legacy Dispatch data. Existing runner/enrollment keys must be recreated. The runner wire protocol for host operations and `/apps/dispatch/api/runner-ws` gateway URL remain compatible when the gateway has `TWODB_CONSOLE_URL` configured.

No runner receives console sessions, host credentials, or S3 credentials. Dispatch does not request object-storage capabilities.

## Build and test

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-dispatch build
pnpm --filter @twodb/plugin-dispatch test
```

The build emits `dist/server.js`, `dist/ui.js`, and `dist/ui.css`. Install the package directory through the console Administration UI, or set:

```sh
PRE_INSTALL_PLUGIN=/absolute/path/to/plugins/dispatch
```

For the legacy gateway runner URL, set `TWODB_CONSOLE_URL` on the gateway. Set `TWODB_GATEWAY_PUBLIC_URL` on the console when the runner-facing gateway origin differs from the console origin; this value is used only in setup instructions.

Focused real-runtime checks:

```sh
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/dispatch-plugin.test.ts
TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium pnpm --filter @twodb/twodb-console exec tsx --test test/dispatch-browser.test.ts
```

## HTTP API

The manifest maps 17 RPC methods to REST under `/apps/dispatch`, authenticated by a workspace API key. Examples: `GET /runners`, `POST /runners`, `POST /exec`, `GET /jobs`, `POST /jobs`, `GET /jobs/logs`, `POST /jobs/terminate`, and `GET|POST /pipelines…`. The console's **`/openapi`** page includes these operations with request/response schemas alongside every other installed plugin. `proxy.http` and console-specific `config.get` intentionally have no public REST mapping.

## RPC surface

- `runners.list`, `runners.create`, `runners.delete`
- `enrollment.list`, `enrollment.create`, `enrollment.delete`
- `exec.run`, `calls.start`, `calls.events`
- `jobs.list`, `jobs.create`, `jobs.get`, `jobs.logs`, `jobs.terminate`, `jobs.input`
- `pipelines.list`, `pipelines.run`, `proxy.http`
- `config.get` (host-supplied public gateway origin)

Finished activity is pruned after seven days. Pipeline artifact upload requires a future Toolkit host bridge; the runner receives an explicit error rather than an unauthenticated fallback.
