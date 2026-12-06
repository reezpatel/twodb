# Overview and current status

## What a plugin is

A TwoDB plugin is a versioned manifest plus a Node.js entry point and, optionally, a browser ESM entry. The console loads the manifest, provisions declared resources, spawns the server entry as a child process, and invokes named domain methods over Effect RPC on a private Unix-domain socket. The plugin uses a second socket to request host-mediated services. Readiness executes an authenticated health RPC, and domain invocation executes the registered handler.

The demo, **Demo Notes**, exercises the main server-side seams:

| Demo method            | Purpose                                                                                                                | Implementation                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `notes.list`           | Decode input and list notes visible to the invocation's workspace and Space filter                                     | `src/handlers.ts`               |
| `notes.create`         | Validate a Space, write a note, optionally store a text attachment, save a user preference, and notify the acting user | `src/handlers.ts`               |
| `notes.attachmentLink` | Check attachment workspace and active-Space ownership, then request a presigned GET                                    | `src/handlers.ts`               |
| `preferences.get`      | Read a user preference through the host capability client                                                              | `src/handlers.ts`               |
| `host.health`          | SDK-provided readiness response; not a demo-owned business method                                                      | `core/plugin-sdk/src/server.ts` |

The console webapp has a built-in Notes screen and dynamically imports/mounts the independent `dist/ui.js` through `PluginOutlet`. Backend integration has run against local PostgreSQL/RustFS; the opt-in Chromium test covers virtual-authenticator passkeys and UI behavior; complete PWA behavior remains unimplemented.

## Source-of-truth map

Use the implementation, not this guide, as the final authority when they diverge:

| Concern                                                   | Current source                                            |
| --------------------------------------------------------- | --------------------------------------------------------- |
| Manifest schema and policy                                | `core/plugin-protocol/src/manifest.ts`                    |
| Invocation, actor, errors, and host data types            | `core/plugin-protocol/src/domain.ts`                      |
| Host and plugin RPC methods                               | `core/plugin-protocol/src/rpc.ts`, `plugin-rpc.ts`        |
| Bootstrap, socket transport, host client, handler runtime | `core/plugin-sdk/src/server.ts`                           |
| Database tag                                              | `core/plugin-sdk/src/database.ts`                         |
| Browser view contract                                     | `core/plugin-sdk/src/browser.ts`                          |
| Test invocation helper                                    | `core/plugin-sdk/src/testing.ts`                          |
| Local resolver and installer                              | `apps/twodb-console/src/installer/`                       |
| PostgreSQL provisioning                                   | `apps/twodb-console/src/provisioning/postgres.ts`         |
| Process lifecycle                                         | `apps/twodb-console/src/runtime/processes.ts`             |
| Host RPC enforcement                                      | `apps/twodb-console/src/runtime/registry.ts`              |
| Storage, preferences, notifications                       | corresponding directories under `apps/twodb-console/src/` |
| Invocation signing and membership checks                  | `apps/twodb-console/src/security/invocation.ts`           |
| Reference plugin                                          | `plugins/demo/src/`, `plugins/demo/plugin.json`           |

## Design rules that are safe to carry forward

1. **The host authenticates the user; the plugin authorizes domain access.** Treat decoded invocation data and signed proof as host-issued context, but still filter every domain query and mutation by that context.
2. **Workspace and Space are separate dimensions.** Every tenant-owned row must carry and query the workspace; Space filtering must be applied deliberately, including the empty-selection case.
3. **Secrets and S3 administration belong to the host.** Plugins receive only their own database connection, bootstrap token, paths, and narrowly requested host operations.
4. **Validate at the boundary.** Decode unknown RPC payloads with Effect Schema. Return typed `HostError` values with stable codes and avoid exposing raw internal failures.
5. **Keep transport and domain logic separate.** Handlers should be ordinary Effects that can be tested with `CurrentInvocation`, `PluginDatabase`, and `PluginClient` provided explicitly.
6. **Declare least privilege.** Use `declared`, not the demo's broad `allow-all-internal`, for reusable plugins.
7. **Make migrations additive and repeatable.** Installation currently re-runs the plugin entry and migration loader on start. Do not assume a one-time installer hook.
8. **Use host services instead of ambient credentials.** Do not add database-admin, object-storage-admin, console-auth, or other control-plane environment variables to a plugin.

## Capability model at a glance

The host's service adapters check manifest capabilities:

| Operation                           | Capability           |
| ----------------------------------- | -------------------- |
| `storage.put`, `storage.presignPut` | `storage.write`      |
| `storage.get`, `storage.list`       | `storage.read`       |
| `storage.delete`                    | `storage.delete`     |
| `storage.presignGet`                | `storage.share`      |
| `preferences.get`                   | `preferences.read`   |
| `preferences.set`                   | `preferences.write`  |
| `notifications.send`                | `notifications.send` |
| `spaces.validate`                   | `spaces.validate`    |

An internal manifest in `allow-all-internal` mode passes these checks. Capabilities beginning `admin.`, `system.`, or `host.` are always denied by `canUseCapability`. **Resource flags are not themselves authorization checks**: setting `resources.objectStorage: false` does not currently block a permitted storage RPC, and setting `resources.database: false` does not prevent an already-provisioned schema from being used by other code. The capability and process are the controls actually in the RPC path.

## Status vocabulary used throughout this guide

- **Implemented** means code exists on the current path. It does not imply production hardening.
- **Partial** means some types or a narrow path exist but end-to-end behavior is missing.
- **Hardening TODO** identifies a concrete discrepancy or missing enforcement that an adopter must address.
- **Future** means there is no current installer/runtime support; examples describe target package expectations only.

When in doubt, inspect the source and run the relevant test before making a stronger claim.
