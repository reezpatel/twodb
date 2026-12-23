# AGENTS.md — Demo Notes plugin

Read `README.md` and `docs/00-authoring-guide.md` first. This package is the small executable reference for the current protocol v1, not a production-ready application. Keep the documentation honest about implemented behavior vs hardening/future work.

## Scope and source of truth

- Server code: `src/server/main.ts`, `src/handlers.ts`, `src/migrations.ts`, `src/domain.ts`.
- Optional UI contract example: `src/ui/main.ts`.
- Manifest: `plugin.json`; its runtime server entry is `dist/server.js`.
- Protocol behavior: `core/plugin-protocol/src/`.
- SDK transport/services: `core/plugin-sdk/src/`.
- Actual host enforcement and lifecycle: `apps/twodb-console/src/`.
- Do not infer behavior from types/manifest fields alone. Check the console service adapter and process/installer code before documenting a feature.

## Build and verification

From repository root:

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-demo build
pnpm --filter @twodb/plugin-demo lint
```

The build must produce `dist/server.js` and `dist/ui.js`. Do not point `plugin.json` at TypeScript source. Keep the Effect baseline aligned: `effect 3.22.6`, RPC `0.76.2`, platform/platform-node `0.97.1`, sql/sql-pg `0.52.1`, experimental `0.61.1`. Protocol currently declares RPC as `^0.76.2`; do not upgrade packages independently.

The demo has a test script but currently no demo test files. Add real tests when changing domain behavior; do not report an empty test glob as coverage. Console integration is opt-in with `TWODB_INTEGRATION=true` and needs PostgreSQL/S3 plus built packages. Local bootstrap returns a bearer `accessToken` used by the integration test; it does not test passkey browser UI. Do not claim the external-service suite ran unless you ran it. `waitReady` executes an authenticated health RPC; still assert domain behavior rather than relying on `active` alone.

## Server rules

- Accept handler input as `unknown` and decode with Effect Schema. Return explicit DTOs, not arbitrary database rows.
- Use `CurrentInvocation` for actor/workspace/Space context. Never accept authoritative tenant/user IDs from method payload.
- Every tenant query/mutation filters by `workspace_id`; apply `spaceFilter` to reads and writes. Selected-empty means no Spaces in the SDK, although current HTTP omitted/empty `spaceIds` becomes all.
- Before creating against a payload Space, validate both `.allows(spaceId)` and Space membership in the current workspace. Use the narrow host `spaces.validate` capability; plugin database roles must not read console tables.
- Before object get/delete/presign, authorize the owner record by workspace **and Space**. `notes.attachmentLink` checks workspace and active Space; preserve both checks.
- Use parameterized Effect SQL. Keep migrations additive, retryable, and tested from prior versions. Migrations run on process start before readiness.
- Use stable `HostError.code` values and safe messages. Never log/return bootstrap JSON, tokens, proofs, database URLs, S3 credentials, or raw failure causes.
- Make retries and partial side-effect failure semantics explicit. SQL, S3, preferences, and notifications are not a distributed transaction.
- Add operation timeouts/cancellation-safe cleanup; the signed invocation deadline is not automatically enforced as a handler Effect timeout.

## Host services and security

- Prefer `permissions.mode: "declared"` in examples for new plugins. Demo `allow-all-internal` is a first-party test convenience, not least privilege.
- Host storage is workspace + source-plugin scoped on the direct host-service path: middleware verifies the socket token/proof and re-signs the caller with the installed plugin ID. Keep regression tests for this binding; do not treat it as a sandbox, and enforce Space authorization in domain code. The bridge enforces manifest declarations and workspace grants, with depth limits and audit; it is not a general event bus.
- `resources.*` flags are not full policy enforcement. External workers use Linux user/mount/network/PID namespaces and private mounts; internal workers run as the same OS user with an allowlisted environment. PostgreSQL schemas remain a plugin resource boundary, not a complete hostile-code sandbox.
- Direct storage put/get is small buffered/base64 RPC; use putStream/getStream for bounded multipart and scoped downloads. `listPage` supports continuation and `list` follows pages. Presigned GET requires `storage.share`; check record authorization first and keep expiry short.
- Preferences are shared by key within workspace/user scope, not private per plugin or Space scoped. Namespace keys and use expected revisions to avoid lost updates. Host-side caller binding supplies `writerPluginId`; test direct-path attribution. The bridge preserves user/workspace/Space context, invocation ID, and trace ID; delegation allowlists remain unenforced.
- Notifications are persisted console in-app records. Do not claim push, realtime, PWA, or exactly-once delivery. Check user presence/recipient policy and use namespaced kinds and safe relative deep links.
- `host.bridge` preserves signed actor/workspace/Space/invocation/trace and enforces caller `bridge.invoke` plus target `bridge.receive` from installed policy. Real integration covers success, both denials, and proof tampering. Manifest delegation allowlists, per-method grants, cycles, quotas, and dedicated audit remain unimplemented; do not call it secure general delegated authorization.
- Bootstrap is currently read from the owner-only file named by `TWODB_PLUGIN_BOOTSTRAP_FILE`. `BOOTSTRAP_FD` is a reserved protocol constant; fd 3 is not inherited. Keep docs aligned with actual spawn behavior.

## UI rules

- `PluginOutlet` serves/imports/mounts `dist/ui.js` and runs cleanup; a separate built-in Notes form also exists. Describe first-party dynamic loading separately from real-browser verification and untrusted-code isolation.
- Browser verification is opt-in via `TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium pnpm --filter @twodb/twodb-console exec tsx --test test/browser.test.ts`. It uses a real Chromium virtual authenticator for first-user registration/sign-in and dynamic UI RPC/cleanup. The separate PWA test covers installability, offline fallback, private-data bypass and update; physical-authenticator and production-proxy certification remain separate.
- First-user passkey setup reserves a candidate in memory during options generation and creates Better Auth/console identity records only after verified WebAuthn. Never create a superadmin during unauthenticated options generation or leave registration closed after a cancelled ceremony.
- Follow `blocks/CONVENTIONS.md` for React UI: one component per file, dumb `partials/`, business logic in `hooks/`, no speculative Blocks additions.
- The demo build uses `packages: "external"` for browser code. Bare runtime dependencies are not automatically resolvable by a browser. Define bundling/host externals before adding runtime Blocks/React imports.
- Do not interpolate untrusted data into `innerHTML`; handle empty `spaceIds`, errors, duplicate submission, and cleanup/abort on unmount. Types are not a browser sandbox. Untrusted UI needs separate-origin/iframe isolation and a narrow validated host message protocol.

## Documentation and prohibited overclaims

When changing behavior, update relevant docs under `docs/` and this file/README. Distinguish **Implemented**, **Partial**, **Hardening TODO**, and **Future**.

Never claim without new implementation and evidence:

- production-ready npm/GitHub installers, remote plugins, or signed/immutable artifacts;
- hot upgrades, automatic rollback, or durable production process supervision;
- browser passkey UI tested, streaming large files, or complete PWA/offline/push;
- untrusted-code UI sandboxing, event pub/sub, or production delegated bridge authorization;
- production crash quarantine; counters are supervisor-local and forced-crash coverage remains incomplete.

Local, exact npm and commit-pinned GitHub sources are staged as immutable content-addressed artifacts. Ed25519 detached signatures are supported/required by policy. Protocol/SDK remain private workspace packages; demo server dependencies are bundled for deployment.
