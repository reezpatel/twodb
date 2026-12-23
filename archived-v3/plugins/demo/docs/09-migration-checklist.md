# Migration and release checklist

Use this checklist when turning the demo into a new plugin, moving a plugin to a new version, or reviewing protocol v1 for broader use. “Done” means verified in code/tests, not merely declared in `plugin.json`.

## A. Create a plugin from the reference

- [ ] Choose a unique lowercase plugin ID (maximum 63 chars) and check database role/schema collisions after hyphen-to-underscore normalization.
- [ ] Align package, manifest, and runtime definition IDs and release versions.
- [ ] Set `manifestVersion: 1`, `protocol.major: 1`, and `protocol.entry: "./dist/server.js"` (or the actual built entry).
- [ ] Use the pinned Effect stack: `effect 3.22.6`, `@effect/rpc 0.76.2`, `@effect/platform 0.97.1`, `@effect/sql 0.52.1`, `@effect/sql-pg 0.52.1`, `@effect/platform-node 0.97.1`, `@effect/experimental 0.61.1`.
- [ ] Prefer `permissions.mode: "declared"`; remove demo `allow-all-internal` unless a trusted first-party reason is documented.
- [ ] Remove unused storage/preference/notification permissions and resource declarations.
- [ ] Leave `publishes`, `subscribes`, and `delegations` empty unless implementing the missing runtime semantics as a separate host change.
- [ ] Replace demo note schemas, tables, migration names/table, notification kinds, preference keys, methods, routes, and deep links.
- [ ] Add a real built UI entry/icon when the plugin has a first-party same-origin view; otherwise omit `ui`. Untrusted UI still requires an isolation design.

## B. Domain and tenancy review

- [ ] Decode every unknown method payload with Effect Schema and explicitly construct response DTOs.
- [ ] Read actor/workspace/Space only from `CurrentInvocation`; never trust those values from payload or browser metadata.
- [ ] Add `workspace_id` (and `space_id` where applicable) to tenant-owned rows and indexes.
- [ ] Filter every read/update/delete/share by workspace and active Space policy.
- [ ] Handle all vs selected vs selected-empty filters deliberately; test the HTTP empty-array-to-all behavior.
- [ ] Validate any payload `spaceId` belongs to the current workspace even when filter is `all`, as the demo now does.
- [ ] Check Space on attachment links and other indirect object access, as the demo does.
- [ ] Define owner/admin/member policy without inventing a role from untrusted input; add a host role contract if needed.
- [ ] Make mutations retry-safe/idempotent and use SQL transactions where appropriate.
- [ ] Define partial-failure semantics across SQL, objects, preferences, and notifications; no distributed transaction exists.
- [ ] Add operation timeouts and cleanup; invocation deadline is not an automatic handler timeout.
- [ ] Return stable typed error codes and safe messages; do not expose causes, secrets, SQL, connection URLs, tokens, or proofs.

## C. Resource and host-service review

### Database/migrations

- [ ] Request database only if needed; never use `POSTGRES_ADMIN_URL` in plugin code.
- [ ] Use `PluginDatabase` and parameterized Effect SQL templates.
- [ ] Run additive, uniquely named migrations before `runPlugin`; use a unique migration table.
- [ ] Test empty install, previous-version upgrade, restart/retry, and failed migration behavior.
- [ ] Review PostgreSQL default privileges, cross-schema access, role attributes, name collisions, connection/statement/lock limits, and backups.
- [ ] Do not claim a schema is a complete hostile-code sandbox.

### Storage

- [ ] Use logical safe relative keys and host-mediated operations only.
- [ ] Add required capabilities (`read`, `write`, `delete`, `share`) and record-level workspace+Space authorization.
- [ ] Verify host-side source-plugin rebinding and `plugin/<actual-source-id>/` paths. Existing real bridge tests reject forged proofs; extend them for direct storage attribution and cross-plugin object isolation.
- [ ] Keep direct put/get to small buffered objects; use putStream/getStream for bounded streaming and test exact size/abort behavior.
- [ ] Test storage pagination or implement real cursor support before promising complete listings.
- [ ] For presigned PUT, return exact URL/method/headers/expiry only to authorized clients; configure S3 CORS.
- [ ] Enforce expected size/content/checksum during verification/finalization; current `expectedSize` is not enforced.
- [ ] For presigned GET, use short expiry, authorize owner record including Space, and avoid sharing URLs across security contexts.
- [ ] Implement upload completion, orphan deletion, and lifecycle cleanup.

### Preferences and notifications

- [ ] Namespace preference keys; shared preference storage is not private per plugin.
- [ ] Use workspace scope for shared workspace-wide settings and user scope for user-within-workspace settings; neither is Space scoped.
- [ ] Decode/validate stored values and support old/missing shapes.
- [ ] Pass `expectedRevision` for compare-and-swap; handle conflicts by re-read/merge/retry.
- [ ] Test `writerPluginId` attribution on direct host-service paths and define behavior for host/system writers. The bridge now preserves user/workspace/Space context.
- [ ] Check non-null user for user preferences and user notifications.
- [ ] Validate recipient membership through host, keep content minimal, namespace kinds, and use safe relative deep links.
- [ ] Do not claim push/realtime/PWA delivery or durable exactly-once notifications from current in-app persistence.

### Bridge

- [ ] Treat the narrow bridge as experimental, not production delegated authorization.
- [ ] Current code preserves the signed actor/workspace/Space/invocation/trace and enforces caller `bridge.invoke` plus target `bridge.receive`. Real integration verifies success, both denials, and forged-workspace proof rejection.
- [ ] Add delegation target allowlists, per-method grants, confused-deputy, cycle, timeout, rate-limit, and dedicated audit tests. Never copy caller identity from plugin input.
- [ ] Do not interpret non-empty manifest delegation declarations as enforcement today.

## D. Process and security hardening gate

The following are host-level prerequisites for untrusted or production plugins, not tasks a plugin manifest can solve:

- [ ] Retain the allowlisted child environment and add OS sandboxing; isolate OS user/container/filesystem/network and enforce `resources.filesystem`.
- [ ] Populate and execute immutable artifacts rather than the mutable local source directory.
- [ ] Verify full artifact/dependency integrity and publisher provenance; current manifest/server/UI/icon SHA-256 is not authentication or complete dependency integrity.
- [ ] Harden plugin-side/host-side proof validation and caller binding across all paths; enforce method/domain policy. Host-service middleware rebinds the installed plugin and basic bridge grants are enforced; delegation allowlists remain unenforced.
- [ ] Test forced crashes and reliable quarantine; counters survive worker restarts within one console but are not persisted across console restart.
- [x] Restore installed plugins on console boot without requiring reinstall/generation increments; covered by the real console-restart integration.
- [ ] Clean up children on readiness/install failure; coordinate timers, explicit stop/restart, and shutdown using generation-aware state.
- [ ] Add CPU/memory/process/log/storage/database quotas and durable log redaction/rotation.
- [ ] Make install/upgrade/rollback/uninstall transactional or compensating and rehearse failures.
- [ ] Require strong non-default `AUTH_SECRET` outside localhost, secure deployment origins/cookies, CSRF/origin review, and browser authentication E2E tests.
- [ ] Do not expose `TWODB_DEV_AUTH=true` bootstrap publicly; it is local-only and returns a one-hour test bearer token. It does not set a browser cookie or test passkey UI.

## E. UI release gate

- [x] Implement generic entry serving/import, route mounting, context updates, and cleanup. Record real-browser verification separately from source inspection.
- [ ] Define bundling/externalization of Blocks, React, SDK, CSS, and assets; current `packages: "external"` does not make bare imports browser-resolvable.
- [ ] Escape untrusted values, avoid unsafe `innerHTML`, handle empty `spaceIds`, errors, retries, and unmount aborts.
- [ ] Use a separate-origin sandbox/capability protocol for untrusted UI; TypeScript types are not isolation.
- [ ] Test CSP, navigation/deep links, S3 CORS, session expiry, accessibility, and responsive layouts.
- [x] Record virtual-authenticator Chromium passkey registration/sign-in E2E; test physical authenticators and production reverse-proxy settings separately.
- [x] Verify installable manifest, service-worker shell, offline fallback, private-data bypass and confirmed update with the opt-in Chromium PWA test.

## F. Version upgrade procedure (current local installer)

1. **Prepare:** choose new version, review manifest/permission/resource diffs, add additive migrations, and back up console/plugin PostgreSQL data plus object data as appropriate.
2. **Build/test:** use the pinned Effect baseline; build protocol, SDK, and plugin; run unit/integration/upgrade tests against a copy of the prior state.
3. **Package:** create a clean built directory with all external runtime dependencies, manifest, server entry, and optional UI/assets. Do not assume the console installs dependencies.
4. **Cutover:** install the verified new release; readiness gates traffic, old-generation in-flight requests drain, and a failed candidate preserves the active release.
5. **Install:** use the current local directory installer/preinstall flow. Reinstall preserves installation ID/database, increments generation, records previous version, and starts the resolved source.
6. **Verify:** check `active` readiness, migration version, domain calls, workspace/Space denial, storage paths/presigning, preferences, notifications, logs, and crash behavior.
7. **Rollback:** use the release endpoint for a previous compatible artifact. Database compatibility is checked from signed manifest fields; schema recovery may still require an explicit forward fix.
8. **Record:** save source commit, complete artifact digest, exact tests/evidence, configuration changes, known limitations, and operator actions.

## G. Explicit non-goals until implemented

Do not check these off based on manifest fields or prototypes:

- [ ] Production-ready npm or GitHub remote installation.
- [ ] Remote plugin execution.
- [ ] Hot/zero-downtime upgrades or automatic rollback.
- [ ] Streaming/resumable large-file APIs.
- [ ] Verified browser passkey UX.
- [ ] Fully complete PWA/offline/push experience.
- [ ] Sandboxed execution of untrusted server/UI code.
- [ ] Event publication/subscription and production delegated bridge authorization (the basic capability-checked bridge is implemented).
- [ ] Production-grade durable supervision/crash quarantine.

These remain hardening/future work. The current demo's value is a concrete local protocol and Effect authoring reference with visible seams to test and improve.
