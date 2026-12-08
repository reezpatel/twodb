# Architecture, trust boundaries, bootstrap, and lifecycle

## Call path

```text
Browser
  │ authenticated HTTP + workspaceId + selected spaceIds + method + payload
  ▼
TwoDB console (Fastify)
  │ session + workspace membership; host signs invocation and deadline
  ▼
RuntimeRegistry ───────────────► generation-specific plugin Unix socket (/rpc)
  │                                isolated Node worker
  │                                bootstrap token + signed invocation
  │                                Effect handler + CurrentInvocation
  │                                     │
  │                                     ├─► plugin PostgreSQL role/schema
  │                                     └─► host capability socket (/rpc or /storage/stream)
  ▼
SQLite control-plane + immutable artifacts + host-mediated S3
```

`PluginRpcs` carries dynamic domain methods. `HostRpcs` carries fixed host capabilities. Binary storage streams share the authenticated private socket but do not use buffered NDJSON bodies. Every public invocation executes the returned Effect; readiness executes authenticated `host.health` before activation.

## Identity and invocation

Console owns Better Auth, users, sessions, memberships, signing, provisioning and S3 credentials. Plugin processes never receive the user's session token or console admin/S3 credentials. The plugin bootstrap is an owner-only file named by `TWODB_PLUGIN_BOOTSTRAP_FILE`, not argv or an inherited fd. It includes a per-generation token, sockets, private paths and optional plugin-only database connection.

The host verifies the invocation HMAC/deadline on plugin-to-host calls, rebinds `caller` to the authenticated socket's installed plugin, and rechecks workspace membership/Space selection. Public HTTP membership checks happen before dispatch. Invocation deadlines are also enforced at the host RPC boundary with a configured timeout.

The plugin-side middleware authenticates the socket token and schema-decodes the invocation; it is not an independent HMAC verifier. A compromised plugin can forward arbitrary bytes, so the console remains the enforcement point for host services and bridge calls.

## Immutable artifact and process boundary

Local directories, exact npm packages and full-commit GitHub archives are materialized into `WORK_DIR/artifacts/<digest>`. The deterministic package digest covers every regular file and dependency, excluding only the detached signature document. Manifest entries cannot escape the package through `..` or realpath symlinks. Runtime integrity checks reject modified bytes and mismatched identity/version/digest. Read-only files are executed from the staged package, not the source directory.

External plugins on Linux run in user/mount/network/PID namespaces with a read-only `/plugin`, private writable `/data` and `/tmp`, private sockets, no host network, and configured CPU/PID/open-file/V8-heap limits. Setup failure refuses external startup. Internal plugins are trusted same-UID workers with a minimal environment. Neither a schema nor a TypeScript type is a hostile-code boundary; use deployment-level container/cgroup policy where physical resource accounting is required.

## Lifecycle

- Install stages, verifies and records a release before spawning it.
- Each generation has its own bootstrap and Unix sockets.
- Readiness is checked against the candidate generation; only then does the active pointer switch.
- In-flight requests to the old generation drain before termination. A failed candidate is terminated and the previous active release is retained.
- Rollback selects a previous release and refuses a database schema below the current release's signed compatibility floor.
- Unexpected exits persist code/signal/restart count in SQLite. Repeated rapid failures quarantine the plugin. Quarantine persists across console restart and requires explicit restart to recover.
- Shutdown stops children and closes scoped RPC/stream resources.

## Database and storage

Plugin database roles/schemas are provisioned by the console and only the plugin-specific connection string is exposed. Role/schema naming, default PostgreSQL grants, cross-schema visibility, connection limits, statement timeouts and backups still require operational review. Database schema compatibility is declared by signed manifest fields.

Storage keys are `workspace/<workspace>/plugin/<actual-caller>/<relative>`. Small `put/get` are buffered compatibility methods. `putStream` performs bounded multipart upload with exact-size enforcement and abort cleanup. `getStream` returns a scoped stream that closes with its caller. `listPage` supports continuation; `list` follows pages. Plugins must enforce domain record workspace/Space authorization before sharing objects.

## Delegated bridge

The source must declare target/method in `delegations`. Connections between trusted internal plugins in `tools/release-plugins.txt` are approved automatically as first-party integrations. Every other connection requires a workspace owner/admin grant. Caller `bridge.invoke`, target `bridge.receive`, authenticated actor, membership/Space, on-behalf-of-user policy and bounded depth are enforced. Invocation/trace context is preserved and each decision is audited. This is a narrow delegated RPC mechanism, not a general event bus.

## Browser and PWA

The console dynamically loads the authenticated, digest-checked plugin UI and calls its cleanup on context change/unmount. Same-origin modules are trusted first-party code, not an untrusted-code sandbox; third-party UI needs a separate-origin/iframe capability protocol.

The console is an installable offline shell with real icons, versioned precache, offline navigation fallback and confirmed updates. Only public shell assets are cached. API/auth/plugin responses and private workspace data are never stored in Cache Storage.

## Remaining operational checks

Review public TLS/reverse-proxy and physical authenticators, key rotation, backups, kernel/cgroup policy, registry/repository availability, archive resource limits, failure injection, and application-specific transaction/idempotency semantics. The platform provides mechanisms; deployment still needs evidence for its own infrastructure.
