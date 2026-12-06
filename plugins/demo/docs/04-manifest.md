# Manifest, permissions, and protocol versioning

Every plugin root must contain `plugin.json`. The console decodes it with `PluginManifest` before provisioning or launching. Unknown JSON properties are not the extension mechanism; use the defined schema and version it deliberately.

## Complete v1 shape

```json
{
  "manifestVersion": 1,
  "id": "acme-notes",
  "name": "Acme Notes",
  "version": "1.0.0",
  "description": "Short human-readable description",
  "trust": "internal",
  "protocol": {
    "major": 1,
    "entry": "./dist/server.js"
  },
  "ui": {
    "entry": "./dist/ui.js",
    "route": "/acme-notes",
    "icon": "./assets/icon.svg"
  },
  "resources": {
    "database": true,
    "objectStorage": true,
    "filesystem": "private"
  },
  "permissions": {
    "mode": "declared",
    "requests": [
      "storage.read",
      "storage.write",
      "storage.delete",
      "storage.share",
      "preferences.read",
      "preferences.write",
      "notifications.send",
      "spaces.validate"
    ],
    "publishes": [],
    "subscribes": []
  },
  "delegations": []
}
```

This is a **schema example**, not a claim that every listed permission is needed. Delete unused capabilities and omit `ui` if there is no UI. The actual demo uses `trust: "internal"` with `allow-all-internal` to exercise services; reuse its broad mode only for trusted first-party experiments.

## Fields

| Field                     | Current contract and enforcement                                                                                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifestVersion`         | Literal `1`. Required.                                                                                                                                                                                                                                                                                             |
| `id`                      | Lowercase, starts with a letter, then lowercase letters/digits/hyphens; 1–63 chars; regex `^[a-z][a-z0-9-]{0,62}$`. Used in paths and database role/schema names.                                                                                                                                                  |
| `name`                    | Non-empty display name, at most 100 chars.                                                                                                                                                                                                                                                                         |
| `version`                 | SemVer-shaped `major.minor.patch` with optional `-prerelease`; no build metadata in the current regex.                                                                                                                                                                                                             |
| `description`             | Optional string; defaults to `""`.                                                                                                                                                                                                                                                                                 |
| `rpc`                     | Optional array of `{ method, description, example? }` documenting domain handlers. The superadmin settings page lists these methods and offers JSON invocation. Defaults to `[]`; it does not register handlers or grant access.                                                                                   |
| `http.routes`             | Optional gateway declarations. With `rpc`, JSON/query input invokes that RPC and returns JSON; without it, requests stream to the plugin HTTP handler. Optional `openapi` supplies parameters, JSON/multipart request bodies, and response schemas for `/openapi`. It documents behavior, never registers a route. |
| `trust`                   | `"internal"` or `"external"`. The installer accepts an optional trust override, but external cannot use broad internal mode. This label does not itself sandbox a process.                                                                                                                                         |
| `protocol.major`          | Literal `1`; resolver also checks it. Incompatible changes need a new major.                                                                                                                                                                                                                                       |
| `protocol.entry`          | Required server entry. Resolved inside the plugin root and must exist. The demo uses `./dist/server.js`.                                                                                                                                                                                                           |
| `ui.entry`                | Browser ESM entry path. `resolveLocalPlugin` validates containment/existence and includes the entry in the artifact digest; the console serves/mounts it.                                                                                                                                                          |
| `ui.route`                | Shell route metadata. The shell mounts any installed plugin with a declared UI when selected.                                                                                                                                                                                                                      |
| `ui.icon`                 | Optional asset metadata. The demo asset exists, is containment-checked, and is hashed; the console currently displays an initial rather than serving that icon.                                                                                                                                                    |
| `resources.database`      | If true, installer provisions or reuses the plugin's PostgreSQL role/schema and includes database bootstrap. If false, `pluginDatabaseLayer` is empty.                                                                                                                                                             |
| `resources.objectStorage` | Declared intent only in current host code; actual storage operations check `permissions` instead.                                                                                                                                                                                                                  |
| `resources.filesystem`    | `"none"` or `"private"`; directories are prepared either way and there is no filesystem capability enforcement/sandbox.                                                                                                                                                                                            |
| `permissions.mode`        | `"declared"` or `"allow-all-internal"`. See below.                                                                                                                                                                                                                                                                 |
| `permissions.requests`    | Strings checked by host services in declared mode. Keep this list minimal and exact.                                                                                                                                                                                                                               |
| `permissions.publishes`   | Declarative event names only. No publisher/event dispatcher is implemented. The demo's `demo.note.created` publication declaration does not publish an event; `host.notify` creates a notification instead.                                                                                                        |
| `permissions.subscribes`  | Declarative names only. No subscription dispatcher is implemented.                                                                                                                                                                                                                                                 |
| `delegations`             | Schema for `{ target, capabilities, workspaces: "selected", onBehalfOfUser }`. Not consulted by current bridge policy; not an implemented delegation grant.                                                                                                                                                        |

## Declared vs broad internal access

In `declared` mode, `canUseCapability` checks exact membership in `permissions.requests`.

```json
{
  "mode": "declared",
  "requests": ["preferences.read", "preferences.write"],
  "publishes": [],
  "subscribes": []
}
```

In `allow-all-internal` mode, an **internal** plugin is allowed all non-admin capability strings checked through this helper. It still cannot obtain `admin.*`, `system.*`, or `host.*` through `canUseCapability`. External plugins cannot use this broad mode; the installer also rejects an attempt to override such a manifest to external trust.

The helper is not a complete authorization system:

- Public invocation `capabilities` starts as `[]`; bridge delegation adds `bridge:<method>`. Domain methods do not automatically enforce it.
- The plugin's domain methods are not automatically guarded by `permissions.requests`; add method-level domain policy yourself.
- `resources.*`, `publishes`, `subscribes`, and `delegations` are not substitutes for an enforced RPC policy.
- No current user consent/approval flow makes a declared permission safe by itself. Treat internal plugins as trusted code, especially because they inherit the console process environment.

## Recommended authoring flow

1. Choose a stable plugin ID; changing it means a new installation/resource identity, not a rename.
2. Keep `package.json`, manifest, and `runPlugin({ definition })` ID/version aligned even though the current resolver does not cross-check them.
3. Set `protocol.entry` to the built ESM server file and build before installation.
4. Start with no UI, no database, and `resources.objectStorage: false` if the plugin does not need them.
5. Use `declared` permissions. Add a capability only with its corresponding host call and tests.
6. Leave event/delegation arrays empty until their runtime semantics exist; notification sending is separate from `publishes`.
7. Validate changes with the protocol's schema tests plus your own valid/invalid manifest tests.

## Protocol evolution rules

- Do not repurpose an existing domain method's payload or success meaning incompatibly. Decode old and new shapes during a transition or add a new method name.
- Return additive response fields only when all consumers' decoding rules permit them.
- Treat host RPCs and bootstrap as a coupled protocol: plugin, SDK, protocol package, and console must move to a new major together when incompatible.
- Keep domain `HostError.code` values stable for programmatic clients; use human-readable messages for diagnostics, not branching logic.
- Bump plugin version and test migrations from the prior released schema. Reinstall increments generation but is not a hot/atomic upgrade.
- Do not rely on the current SHA-256 manifest/server/UI/icon digest as provenance or a complete artifact hash. It neither authenticates the publisher nor covers all executable/dependency inputs.
