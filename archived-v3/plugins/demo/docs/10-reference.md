# API and environment reference

This is a compact reference for the current source. Method payloads below describe SDK-facing arguments; actual RPC envelopes also carry `invocation` and wrap successful values in `{ value }`.

## SDK exports

### `@twodb/plugin-sdk` and `/server`

- `readPluginBootstrap(file?)`: reads `TWODB_PLUGIN_BOOTSTRAP_FILE` when no path is supplied.
- `runPlugin({ definition, layer? })`: serves registered handlers on the bootstrap plugin socket.
- `pluginDatabaseLayer(bootstrap)`: provides `PgClient` when bootstrap contains database configuration, otherwise `Layer.empty`.
- `PluginClient`: Effect Tag for host services.
- `PluginDatabase`: alias of `PgClient.PgClient`.
- `CurrentInvocation`, `HostError`: protocol exports re-exported by server.
- `createSocketRpcClient`, `serveSocketRpc`: exported from the implementation module, although not all are re-exported through the package root; normal plugins should use `runPlugin` rather than build their own transport.

Definition:

```ts
{
  id: string;
  version: string;
  handlers: Record<string, (payload: unknown, invocation: PluginInvocation) => Effect.Effect<unknown, HostError, unknown>>;
}
```

### `@twodb/plugin-sdk/testing`

- `testInvocation(workspaceId = "workspace-test", spaceIds = [])`
- `testEffect(effect)` = `Effect.runPromise(effect)`

Test-only; empty Space IDs produce `SpaceFilter.all`.

### `@twodb/plugin-sdk/browser`

- `ConsolePluginContext`
- `ConsolePluginView`
- `ConsolePluginModule`
- `isTrustedInternal(manifest)`: checks internal + broad internal mode; it is a metadata predicate, not a browser sandbox decision.

## `PluginClient` methods

```ts
interface PluginClientService {
  bootstrap: PluginBootstrap;
  invocation: Effect<PluginInvocation, never, CurrentInvocation>;
  storage: {
    put(key, data: Uint8Array, contentType = "application/octet-stream"):
      Effect<ObjectMetadata, HostError, CurrentInvocation>;
    get(key): Effect<
      { metadata: ObjectMetadata; content: Uint8Array },
      HostError,
      CurrentInvocation
    >;
    list(prefix = ""): Effect<ObjectPage, HostError, CurrentInvocation>;
    delete(key): Effect<void, HostError, CurrentInvocation>;
    presignPut(key, expectedSize, contentType = "application/octet-stream"):
      Effect<PresignedOperation, HostError, CurrentInvocation>;
    presignGet(key): Effect<PresignedOperation, HostError, CurrentInvocation>;
  };
  preferences: {
    get(scope: "workspace" | "user", key):
      Effect<PreferenceValue | null, HostError, CurrentInvocation>;
    set(scope, key, value, expectedRevision = null):
      Effect<PreferenceValue, HostError, CurrentInvocation>;
  };
  notify(input): Effect<{ id: string }, HostError, CurrentInvocation>;
  spaces.validate(spaceId): Effect<boolean, HostError, CurrentInvocation>;
  bridge(target, method, payload): Effect<unknown, HostError, CurrentInvocation>;
}
```

See [Host services](./06-host-services.md) for capability and security caveats. `presignPut` currently discards size at enforcement, and `bridge` is a narrow experimental capability, not production delegated authorization.

## Host RPC v1

All use Effect RPC NDJSON over a private Unix socket at `/rpc`, with `x-twodb-plugin-token` authentication and invocation payload. `AuthHeaders` also names `x-twodb-plugin-invocation`, but current transport carries invocation in the RPC payload rather than depending on that header.

| RPC                  | Main fields                                      | Success value                             |
| -------------------- | ------------------------------------------------ | ----------------------------------------- |
| `host.health`        | invocation                                       | `HealthStatus`                            |
| `storage.put`        | key, contentBase64, contentType                  | `ObjectMetadata`                          |
| `storage.get`        | key                                              | `{ metadata, contentBase64 }`             |
| `storage.list`       | prefix, cursor, limit                            | `ObjectPage`                              |
| `storage.delete`     | key                                              | `{ deleted }`                             |
| `storage.presignPut` | key, contentType, expectedSize, expiresInSeconds | `PresignedOperation`                      |
| `storage.presignGet` | key, expiresInSeconds                            | `PresignedOperation`                      |
| `preferences.get`    | scope, key                                       | `{ preference: PreferenceValue \| null }` |
| `preferences.set`    | scope, key, value, expectedRevision              | `PreferenceValue`                         |
| `notifications.send` | notification                                     | `{ id }`                                  |
| `spaces.validate`    | spaceId                                          | `{ valid: boolean }`                      |
| `bridge.invoke`      | target, method, payload                          | unknown                                   |

`PluginRpcs` contains `plugin.invoke` with `{ invocation, method, payload }` and returns `{ value: unknown }`. `host.health` is also recognized inside `runPlugin` as the plugin readiness method used by the supervisor.

`PluginError` remains an alias for `HostError`. Current host services use `HostError` with stable string codes. Branch on actual `HostError.code`, not on an assumption that every specialized class is thrown.

Common host error codes include `permission_denied`, `invalid_object_key`, `storage_failed`, `invalid_preference`, `preference_revision_conflict`, `preference_read_failed`, `preference_write_failed`, `user_required`, `notification_recipient_invalid`, `notification_failed`, `rpc_authenticated`, `rpc_context`, `workspace_forbidden`, `host_unavailable`, `plugin_unavailable`, `deadline_exceeded`, `method_not_found`, `plugin_failed`, and `plugin_defect`. This list is descriptive, not a closed exhaustive schema; always handle unknown codes gracefully.

## Console HTTP endpoints

All authenticated routes use the console's Better Auth session (cookie or bearer as supported by the auth setup). JSON responses/errors are subject to current Fastify behavior.

| Route                                   | Auth                                                              | Purpose                                                                                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /healthz`                          | Public                                                            | Console/protocol health only; not per-plugin health.                                                                                                                  |
| `ALL /api/auth/*`                       | Auth flow                                                         | Better Auth/passkey endpoints. Virtual-authenticator Chromium flow is covered separately from physical/production auth verification.                                  |
| `POST /api/dev/bootstrap`               | Enabled only for exact `DOMAIN=localhost` + `TWODB_DEV_AUTH=true` | Seed/get local identity and default Space; return a one-hour bearer `accessToken`. No browser cookie/passkey flow.                                                    |
| `GET /api/session`                      | User                                                              | Current user and memberships.                                                                                                                                         |
| `GET /api/spaces?workspaceId=...`       | User + workspace member                                           | Spaces in workspace.                                                                                                                                                  |
| `GET /api/openapi.json`                 | User                                                              | Fresh combined OpenAPI 3.1 document for every installed plugin HTTP surface. Paths include `/apps/<plugin-id>` and operations include typed schemas where declared.   |
| `GET /api/plugins`                      | User                                                              | Installed plugin summaries/status/UI metadata.                                                                                                                        |
| `GET /api/notifications`                | User                                                              | Latest 100 notifications for current user.                                                                                                                            |
| `POST /api/notifications/:id/read`      | User + notification owner                                         | Mark read.                                                                                                                                                            |
| `POST /api/plugins/:id/:method`         | User + workspace member                                           | Invoke plugin method through `Effect.runPromise`. The settings RPC inspector selects workspace and Space context; user identity comes from the authenticated session. |
| `POST /api/admin/plugins/install`       | Superadmin                                                        | Local directory install only; body `{ source, trust? }`.                                                                                                              |
| `GET /api/admin/plugins/:id`            | Superadmin                                                        | Plugin description, trust/status/version, and documented `rpc` method catalog for the settings inspector.                                                             |
| `POST /api/admin/plugins/:id/start`     | Superadmin                                                        | Start a stopped/failed installed artifact; idempotent. Quarantined plugins require explicit Restart.                                                                  |
| `POST /api/admin/plugins/:id/stop`      | Superadmin                                                        | Stop the worker, cancel automatic restart, and persist stopped state across console restarts; idempotent.                                                             |
| `POST /api/admin/plugins/:id/reinstall` | Superadmin                                                        | Fetch/read the recorded source again, install a new generation even for an identical build, retain data/secrets, and activate after readiness.                        |
| `POST /api/admin/plugins/:id/restart`   | Superadmin                                                        | Stop/start or recover quarantine; install performs hot readiness cutover.                                                                                             |

Invocation request body:

```json
{
  "workspaceId": "workspace-id",
  "spaceIds": ["space-id"],
  "payload": {}
}
```

Response is `{ "value": ... }`; route errors currently become `503` with an error message, while missing workspace membership is `403`. Omitted/empty `spaceIds` becomes all Spaces. A plugin route can be used for any named method registered by the target plugin; input/domain authorization remains the plugin's responsibility.

## Console environment

`apps/twodb-console/src/config.ts` loads the following. `TWODB_DEV_AUTH` is read separately by the server.

| Variable                   | Default                                       | Notes                                                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORK_DIR`                 | `./.twodb-console`                            | Resolved to absolute path. Contains console SQLite, sockets, runtime secrets, plugin directories.                                                                                                                           |
| `POSTGRES_ADMIN_URL`       | `postgres://twodb:twodb@localhost:5432/twodb` | Console-only administrative provisioning connection. Never pass to plugin business code.                                                                                                                                    |
| `S3_ENDPOINT`              | `http://localhost:9000`                       | S3-compatible endpoint.                                                                                                                                                                                                     |
| `S3_REGION`                | `us-east-1`                                   | S3 region.                                                                                                                                                                                                                  |
| `S3_BUCKET`                | `twodb`                                       | Single configured host bucket; keys are intended to be workspace/plugin scoped.                                                                                                                                             |
| `S3_ACCESS_KEY_ID`         | `twodb`                                       | Local default, not production credential guidance.                                                                                                                                                                          |
| `S3_SECRET_ACCESS_KEY`     | `twodb-secret`                                | Local default; the host uses it for S3 and does not pass it to the plugin child environment.                                                                                                                                |
| `S3_FORCE_PATH_STYLE`      | `true`                                        | Effect boolean config; set explicitly for your S3 implementation.                                                                                                                                                           |
| `DOMAIN`                   | `localhost`                                   | Validated as lowercase DNS hostname/localhost; controls local URL behavior and passkey relying-party ID.                                                                                                                    |
| `PORT`                     | `6422`                                        | Console HTTP port when `TWODB_CONSOLE_PORT` is unset.                                                                                                                                                                       |
| `TWODB_CONSOLE_PORT`       | unset                                         | Console-specific override; takes precedence over the shared app `PORT`. Used by `pnpm run local:v3-stack`.                                                                                                                  |
| `PASSKEY_RP_ID`            | derived from `DOMAIN`                         | Explicit WebAuthn relying-party ID. The v3 launcher uses the public hostname (normally `divine.local`), not a LAN IP address.                                                                                               |
| `PRE_INSTALL_PLUGIN`       | empty                                         | Optional comma-separated local directories installed/started before listen.                                                                                                                                                 |
| `PLUGIN_WATCH_LOCAL`       | `false` (`true` in `local:v3-stack`)          | Local development only: watch installed local source directories, build when `package.json` has a build script, debounce changes, and stage/health-check a new release. Remote sources and stopped plugins are not watched. |
| `PLUGIN_WATCH_DEBOUNCE_MS` | `400`                                         | Quiet-period debounce for local filesystem events.                                                                                                                                                                          |
| `PLUGIN_WATCH_QUIET_MS`    | `800`                                         | Extra settling delay after the last event before build/reinstall. Generated `dist` output is ignored when a build script exists.                                                                                            |
| `AUTH_SECRET`              | `development-only-not-for-production`         | Startup fails with this default outside localhost/`*.localhost`. Use a strong secret in any real deployment. Also signs invocation proofs.                                                                                  |
| `TWODB_DEV_AUTH`           | unset/false                                   | Must be exactly `"true"` and exact `DOMAIN=localhost` to expose dev bootstrap. Returns local bearer `accessToken`; no browser cookie/passkey test.                                                                          |
| `HOST`                     | `127.0.0.1`                                   | Listen address.                                                                                                                                                                                                             |
| `CONSOLE_URL`              | derived                                       | Explicit public auth/console base URL. Local default `http://localhost:<PORT>`; otherwise scheme + `console.<DOMAIN>`.                                                                                                      |
| `PUBLIC_SCHEME`            | `https`                                       | `http` or `https`; local defaults to HTTP when no explicit console URL.                                                                                                                                                     |
| `NODE_ENV`                 | child gets existing or `production`           | Console spawn behavior; not a plugin configuration API.                                                                                                                                                                     |

The child receives an allowlisted environment: `PATH`, `HOME` set to its private data directory, `TWODB_PLUGIN_BOOTSTRAP_FILE`, and `NODE_ENV`. It does not receive the console environment wholesale. External workers use Linux user/mount/network/PID namespaces and private mounts; internal trusted workers remain same-UID processes. Plugin authors must read resource configuration from `PluginClient.bootstrap`, not rely on inherited host variables.

## Demo manifest vs runtime

| Item                        | Current value                                                           |
| --------------------------- | ----------------------------------------------------------------------- |
| Package                     | `@twodb/plugin-demo`                                                    |
| Manifest/runtime ID         | `demo`                                                                  |
| Manifest/runtime version    | `1.0.0` (package version separately `0.1.0`)                            |
| Protocol / manifest         | `1` / `1`                                                               |
| Trust / permission mode     | `internal` / `allow-all-internal`                                       |
| Built server entry          | `dist/server.js`                                                        |
| Declared UI entry / route   | `dist/ui.js` / `/demo`                                                  |
| Methods                     | `notes.list`, `notes.create`, `notes.attachmentLink`, `preferences.get` |
| SQL table / migration table | `notes` / `demo_migrations`                                             |
| User preference             | `demo.lastspace`                                                        |
| Notification kind on create | `demo.note.created`                                                     |
| Declared publication        | `demo.note.created` (no event bus implementation)                       |
| Declared icon               | `assets/icon.svg`                                                       |
| Normal console              | `http://localhost:6422`                                                 |

The broad permissions and small buffered attachment are deliberate demo conveniences. They are not recommended defaults for a new production plugin.
