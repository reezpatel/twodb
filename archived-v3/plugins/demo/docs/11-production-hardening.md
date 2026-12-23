# Production hardening and plugin releases

This implementation supports immutable signed local/npm/GitHub packages, hot readiness cutover, delegated bridge authorization, streaming storage, Linux worker isolation, durable supervision, and an offline console shell. These are concrete code paths, not a promise that a deployment needs no operational review.

## Artifact sources

| Source          | Example                                                      | Requirement                                                                                                 |
| --------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Local directory | `/srv/plugins/my-plugin`                                     | Built `plugin.json` and declared entries                                                                    |
| npm             | `npm:@acme/notes@1.2.3`                                      | Exact semver (recommended), HTTPS registry/tarball (loopback allowed for tests), SHA-512 registry integrity |
| npm latest      | `npm:@acme/notes@latest` or `npm:@acme/notes`                | Resolves on every console restart; changed releases use the normal health-checked upgrade flow              |
| GitHub          | `github:acme/notes@0123456789012345678901234567890123456789` | Full commit SHA; branch/tag/`latest` rejected                                                               |

All are copied into `WORK_DIR/artifacts/<sha256>`. The package digest covers every regular file (except the detached signature document), including built server/UI/assets and materialized dependencies. Manifest entry containment and realpath/symlink escapes are checked. Read-only staged bytes are executed, never the mutable source directory. Archive traversal and excessive file counts are rejected.

## Signing

Create an Ed25519 release signature over the exact bytes returned by the artifact digest algorithm:

```ts
import { sign } from "node:crypto";
import { digestArtifact, signableArtifactDigest } from "./apps/twodb-console/src/artifacts/integrity.js";

const digest = await digestArtifact(packageDirectory);
const signature = sign(null, signableArtifactDigest(digest), privateKey).toString("base64");
```

Place this at package root as `twodb-plugin.signature.json`:

```json
{
  "version": 1,
  "algorithm": "ed25519",
  "keyId": "release-2026",
  "digest": "<64 lowercase hex characters>",
  "signature": "<base64 64-byte signature>"
}
```

Configure console trust, not the install request:

```sh
PLUGIN_REQUIRE_SIGNATURES=true
PLUGIN_TRUSTED_SIGNERS='[{"keyId":"release-2026","publicKey":"<base64 raw 32-byte Ed25519 key>"}]'
```

No caller-supplied key is accepted as trusted. Missing/invalid signatures fail closed when required. External plugins must use the Linux sandbox; `PLUGIN_SANDBOX_EXTERNAL=false` is rejected outside localhost.

## Upgrade and rollback

- `POST /api/admin/plugins/install` accepts `{ source, trust? }` for local, npm, or pinned GitHub sources.
- `GET /api/admin/plugins/:id/releases` lists release history and schema compatibility.
- `POST /api/admin/plugins/:id/rollback` selects a previous compatible release.
- `resources.databaseSchemaVersion` and `resources.rollbackCompatibleWith` are signed manifest fields. Rollback refuses an older schema below the current release's compatibility floor.
- A new worker gets its own sockets and bootstrap. Only authenticated health success permits traffic cutover. In-flight old-generation requests drain before termination; a failed candidate leaves the previous active release serving.
- Generation records remain for audit/recovery. Do not delete release directories while installed or needed for rollback.

## Delegated bridge policy

A source manifest must declare target/method:

```json
"delegations": [{
  "target": "target-plugin",
  "capabilities": ["target.method"],
  "workspaces": "selected",
  "onBehalfOfUser": true
}]
```

A connection between two trusted internal plugins in `tools/release-plugins.txt` is approved automatically. For any custom or external plugin, a workspace owner/admin then approves it:

```sh
curl -X POST "$CONSOLE/api/admin/delegations" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  --data '{"workspaceId":"...","source":"source-plugin","target":"target-plugin","method":"target.method"}'
```

`DELETE /api/admin/delegations/:id` revokes it. Every call checks source `bridge.invoke`, target `bridge.receive`, manifest declaration, and either first-party trust or a workspace grant, plus actor/membership/Space filter and delegation depth. Invocation ID, trace, actor and Space filter are preserved; calls are recorded in `audit_event`. This is not an unrestricted event bus.

## Streaming storage

Use the Effect SDK in a handler:

```ts
const host = yield * PluginClient;
const metadata = yield * host.storage.putStream("uploads/file.bin", sourceStream, { expectedSize, contentType: "application/octet-stream" });
const download = yield * host.storage.getStream("uploads/file.bin");
// Consume download.stream within the Effect Scope; closing the scope aborts it.
const page = yield * host.storage.listPage("uploads/", { limit: 100, cursor: null });
```

Uploads use bounded `@aws-sdk/lib-storage` multipart concurrency, exact expected-byte enforcement, and abort/multipart cleanup. Downloads are not base64-buffered. The small `put/get` compatibility methods remain buffered and size-limited. Storage keys remain workspace + source-plugin scoped and record authorization remains plugin-owned.

## Worker resources and supervision

Linux external workers run in user/mount/network/PID namespaces, with read-only artifact, private writable data/tmp/socket mounts, no host network, and configured CPU/PID/open-file/V8-heap limits. Internal plugins are trusted same-UID processes with a minimal environment. Namespace/rlimit setup fails closed; cgroup delegation and physical memory accounting still require deployment-level support.

Relevant configuration: `PLUGIN_READY_TIMEOUT_MS`, `PLUGIN_INVOCATION_TIMEOUT_MS`, `PLUGIN_MAX_RESTARTS`, `PLUGIN_MEMORY_MB`, `PLUGIN_CPU_SECONDS`, `PLUGIN_MAX_PROCESSES`, `PLUGIN_MAX_OPEN_FILES`.

Crash counters and quarantine persist in SQLite across console restarts. Readiness failures clean up the candidate. `POST /api/admin/plugins/:id/restart` is the explicit quarantine recovery action.

## PWA security boundary

The console builds a manifest with 192/512 icons, versioned shell precache, root-scoped service worker, offline navigation fallback, and explicit reload-to-update flow. Only six public shell assets are cached. `/api/*`, `/plugin-assets/*`, authenticated navigations, and arbitrary runtime URLs are never stored in Cache Storage. Offline mode does not make private workspace data available or permit passkey ceremonies without a connection.

## Verification

See [Testing and packaging](./08-testing-and-packaging.md) for unit, integration, real browser, streaming, sandbox, remote artifact and PWA commands. Physical authenticators, public production proxy/TLS, OS kernel policy, and external infrastructure failure drills remain deployment-specific checks.
