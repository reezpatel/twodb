# Testing and packaging

## Build order

Build protocol, SDK, demo, console and webapp in that order. Protocol/SDK emit runtime JavaScript used by the other packages:

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-demo build
pnpm --filter @twodb/twodb-console build
pnpm --filter @twodb/twodb-console-webapp build
```

The demo server is bundled with runtime dependencies for a self-contained signed artifact. UI uses an ESM `ConsolePluginView` and should deliberately bundle or host-provide runtime dependencies. Do not point manifests at TypeScript source.

## Unit and host integration

```sh
pnpm --filter @twodb/plugin-protocol test
pnpm --filter @twodb/plugin-sdk test
pnpm --filter @twodb/plugin-demo test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console test
```

The console suite covers signature/digest verification, local/npm/GitHub source parsing and controlled downloads, traversal/symlink rejection, authenticated streaming storage, preference revisions, notification/persistence, delegated bridge success/denial/tampering, immutable release cutover/rollback, failed-upgrade preservation, external sandbox host-file/network denial, crash quarantine across console restart, and explicit recovery. It uses isolated temporary work directories and the configured local PostgreSQL/RustFS services; release roles/objects remain operational test data in those services.

The full integration test packages the built Demo with a unique short `it-*` plugin ID before installation. This is essential: provisioning an existing plugin ID rotates its dedicated PostgreSQL role password. Never run an isolated test against a live plugin ID such as `demo`, or its persisted runtime credential will stop matching the server. Unique IDs also isolate S3 key namespaces. Test bridge socket paths are asserted to fit Linux's Unix-domain socket length limit. After accidentally rotating a local role, re-provision that role, update the encrypted credential and private runtime bootstrap together, then use explicit plugin restart to clear quarantine. Do not delete the workspace or Demo schema to recover it.

Streaming transport unit tests cover binary chunks/metadata, source failure, short-body rejection, structured errors and scope-based download cancellation. `test/storage-bridge.test.ts` exercises real host/S3 integration when enabled.

## Real browser auth/microfrontend

```sh
TWODB_BROWSER_TEST=true \
CHROMIUM_PATH=/path/to/chromium \
pnpm --filter @twodb/twodb-console exec tsx --test test/browser.test.ts
```

This starts an isolated console with `TWODB_DEV_AUTH=false` and uses a CDP virtual authenticator for first-user registration, sign-out/sign-in, second anonymous registration rejection, dynamic plugin RPC, unmount/remount, delayed-import cleanup and administration navigation. It also verifies the real console's root-scoped service worker and exact static shell cache. No browser token is stored in localStorage.

## PWA installability/offline/update

```sh
TWODB_PWA_TEST=true \
CHROMIUM_PATH=/path/to/chromium \
pnpm --filter @twodb/twodb-console-webapp test:pwa
```

This verifies manifest parsing, installability, 192/512 icons, six precached public assets, root scope, offline deep-link fallback, private-data cache bypass, confirmed update, and old-cache cleanup. It does not simulate physical authenticators or production TLS/proxy infrastructure.

## Artifact packaging and signing

Local packages contain at least `plugin.json`, built server entry, optional UI/icon, and all runtime files/dependencies. Exact npm versions and full GitHub commit SHAs are supported. Registry SHA-512 integrity is required; mutable `latest`, branches and tags are rejected. Detached Ed25519 signatures are checked against console-configured trusted keys. See [Production hardening](./11-production-hardening.md) for the signature JSON and deployment configuration.

The staged package is content-addressed and read-only. Do not edit it in place: make a new release. Upgrade activation is readiness-gated, drains old in-flight calls, and retains compatible previous artifacts for rollback. Failed installation/readiness does not displace a healthy active release.

## Remaining test responsibilities for plugin authors

Add domain tests for malformed inputs, all/selected/empty Space filters, cross-workspace records, user roles, idempotency, transaction failures, notification recipient policy, object ownership, upload aborts and migration compatibility. Platform integration tests do not replace your domain's authorization tests. Test physical authenticators and production proxy/TLS, registry/repository availability, OS resource policy and backup/restore separately.
