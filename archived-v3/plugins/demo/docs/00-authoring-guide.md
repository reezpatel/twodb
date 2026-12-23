# TwoDB plugin authoring guide

> **Status:** guide to the **current, experimental protocol v1 implementation**, not a stable public SDK or a production security certification. Behavior labeled **Implemented** is present in the source tree today. **Limitation**, **Hardening TODO**, and **Future** items are not complete features. The demo is the executable reference, not a production-ready application template.

Use this guide when creating another plugin from `plugins/demo`. Keep `plugins/demo` as the smallest reference rather than copying speculative host features into it.

## Documentation map

1. [Overview and current status](./01-overview.md)
2. [Architecture, trust boundaries, bootstrap, and lifecycle](./02-architecture.md)
3. [Quickstart: build and run the demo locally](./03-quickstart.md)
4. [Manifest, permissions, and protocol versioning](./04-manifest.md)
5. [Effect handlers, database, migrations, and tenancy](./05-handlers-and-data.md)
6. [Host services: storage, preferences, notifications, and bridge](./06-host-services.md)
7. [Microfrontend contract and Blocks](./07-microfrontend.md)
8. [Testing and packaging](./08-testing-and-packaging.md)
9. [Migration and release checklist](./09-migration-checklist.md)
10. [API and environment reference](./10-reference.md)

## The smallest useful path

A new local plugin needs:

```text
my-plugin/
├── plugin.json                 # validated protocol-v1 manifest
├── package.json
├── build.mjs                   # or another build that emits the entries below
├── tsconfig.json
├── src/
│   ├── domain.ts               # Effect Schema request/response/error definitions
│   ├── handlers.ts             # Effect-based methods and authorization checks
│   ├── migrations.ts           # only when resources.database is true
│   ├── server/main.ts          # bootstrap, migrations, runPlugin()
│   └── ui/main.ts              # optional ConsolePluginView
└── dist/
    ├── server.js               # manifest protocol.entry; required at install time
    └── ui.js                   # manifest ui.entry when UI is declared
```

Copy the demo's **dependency versions and build shape**, not its `allow-all-internal` policy. Prefer `permissions.mode: "declared"` and list only the capabilities used. Keep the manifest ID, version, `definition.id`, and `definition.version` in sync.

## Version baseline

The plugin stack is deliberately pinned together. At the time of this document, use:

| Package                 | Version  |
| ----------------------- | -------- |
| `effect`                | `3.22.6` |
| `@effect/rpc`           | `0.76.2` |
| `@effect/platform`      | `0.97.1` |
| `@effect/sql`           | `0.52.1` |
| `@effect/sql-pg`        | `0.52.1` |
| `@effect/platform-node` | `0.97.1` |
| `@effect/experimental`  | `0.61.1` |

`@twodb/plugin-protocol` and `@twodb/plugin-sdk` are version `0.1.0`, **private**, workspace-only packages here. The protocol package declares `@effect/rpc` with `^0.76.2`, while the SDK pins `0.76.2`; treat `0.76.2` as the supported baseline for plugins until the whole stack is deliberately moved together. Do not independently upgrade Effect packages in one plugin and assume wire compatibility.

The demo builds its server for Node 22 ESM and its UI for an ES2022 browser. The console actually launches `dist/server.js` with the current Node executable. `package.json` version `0.1.0` and manifest/definition version `1.0.0` are separate fields in this demo; that is not an example to imitate—choose one release version and keep package, manifest, and runtime definition aligned.

## What is demonstrably implemented

- Schema-validated manifest v1, plugin IDs, invocation context, typed host errors, and capability checks.
- A local-directory installer and `PRE_INSTALL_PLUGIN` startup hook.
- One spawned Node process per installed plugin, private Unix-domain sockets, Effect RPC with NDJSON, token authentication, HMAC-signed invocation proofs, deadlines, and readiness checks. Readiness waits for the socket and executes the authenticated health RPC before marking the plugin active.
- Plugin-owned PostgreSQL role/schema provisioning and Effect SQL migrations.
- Host-mediated S3-compatible object operations, including presigned `PUT` and `GET` responses.
- Workspace/user preferences with revisions and writer attribution.
- Persistent console notifications and read endpoints.
- A typed `ConsolePluginView` browser contract and a demo ESM UI bundle.
- Unit tests for manifest policy, bootstrap loading, invocation proof tampering, preference revisions, and storage keys; an opt-in real console/Postgres/S3/demo integration test covering full console restart and bridge policy/tampering.

## What must not be inferred from that list

- **Local, exact-version npm, and commit-pinned GitHub installation are implemented; packages are staged as immutable artifacts and can require Ed25519 signatures.** See [Production hardening](./11-production-hardening.md) for source/signing policy and operational caveats.
- The supervisor persists crash/quarantine state, uses generation-scoped sockets, readiness cutover, in-flight draining, and failed-upgrade recovery. Linux external workers are namespace-sandboxed and resource-limited. Installed plugins are restored on console boot and crash counters persist across worker instances. Cancellation propagation, resource governance, and production-grade orchestration still need hardening.
- Direct `storage.put`/`get` remain buffered compatibility APIs. Use `storage.putStream` and `storage.getStream` for bounded multipart uploads and scoped streaming downloads; `listPage` provides cursors. Presigning transfers the URL-creation work, not an end-to-end host-managed resumable upload system.
- The console serves the declared UI module through an authenticated, digest-checked route and mounts its `ConsolePluginView`. The Notes list/editor is still a built-in console screen; the real Chromium test verifies mount/unmount and plugin RPC separately from the backend integration test.
- The console uses the Better Auth passkey browser client. An opt-in real Chromium test uses a virtual authenticator to verify first-user registration, sign-out/sign-in, closed second anonymous registration, and plugin UI behavior. This is not physical-authenticator or production-proxy certification. Local integration uses `TWODB_DEV_AUTH=true` to seed identity and issue a short-lived bearer access token for HTTP testing; it does not create a browser cookie or exercise passkey UI.
- The console has an installable manifest, real icons, versioned service-worker shell, offline fallback, update flow, and explicit private-data cache exclusion. This is a static/offline shell, not offline access to private workspace data.
- Manifest `publishes`, `subscribes`, and `delegations`, plus invocation `capabilities`, are mostly contract placeholders. They are not an event bus, delegated authorization engine, or complete per-call permission system.
- The bridge enforces source/target capabilities, manifest target/method declarations, workspace-admin grants, user-presence policy, bounded delegation depth, and audit events while preserving actor/Space/trace context.

See the detailed warnings in each chapter and the consolidated checklist before building anything beyond a trusted local demo.
