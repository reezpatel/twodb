# Crates

The framework of TwoDB: a self-hosted server that runs plugins. Each workspace has its own SQLite file. It also does work in the background. Apps keep a part of the data on the device and work offline.

| Crate | What it does | Used by |
|---|---|---|
| [twodb-server](twodb-server/README.md) | The program: settings, HTTP and WebSocket, admin commands, TypeScript types | Run by you |
| [twodb-contract](twodb-contract/README.md) | Describes what a plugin offers: methods, jobs, events, tables, errors | Contracts, apps |
| [twodb-sdk](twodb-sdk/README.md) | Everything a plugin needs to do its work | Plugins |
| [twodb-sdk-test](twodb-sdk-test/README.md) | Runs plugins inside a test | Plugin tests |
| [twodb-kernel](twodb-kernel/README.md) | Runs the plugins and passes calls between them | Server, desktop app |
| [twodb-workspace](twodb-workspace/README.md) | The database file of each workspace, with members and spaces | Kernel |
| [twodb-identity](twodb-identity/README.md) | Accounts, keys, invites and super admins | Server |
| [twodb-signin](twodb-signin/README.md) | Signing in with passkeys and login providers | Server |
| [twodb-files](twodb-files/README.md) | Keeps the files of plugins in S3 | Server |
| [twodb-http](twodb-http/README.md) | Requests to other servers, but not to the own network | SDK, plugins |
| [twodb-order](twodb-order/README.md) | Places in a list that people sort by hand | Plugins |
| [twodb-push](twodb-push/README.md) | Encrypts and signs notifications for closed browsers | Kernel |
| [twodb-macros](twodb-macros/README.md) | The macros of the contract and SDK crates | Not used directly |
| [db-sync](db-sync/README.md) | Offline sync for SQLite | Server, apps |

## Who depends on whom

```text
contract of a plugin ─► twodb-contract ─► twodb-macros
plugin ─► twodb-sdk ─► twodb-contract
twodb-server ─► twodb-kernel ─► twodb-sdk
             ─► twodb-files ─► twodb-sdk
             ─► twodb-signin ─► twodb-identity ─► twodb-workspace
                twodb-kernel ─► twodb-workspace ─► db-sync
test   ─► twodb-sdk-test ─► twodb-kernel
```

A plugin never depends on the kernel or on another plugin, only on contracts. `db-sync` knows nothing about plugins.

## Where a plugin lives

```text
contracts/<id>-api/   crate <id>-api: what others may see; types only
plugins/<id>/
  plugin.toml         the manifest
  server/             crate <id>: the plugin itself
  core/               crate <id>-core, optional: logic that also works without the kernel
  ui/                 optional: its screens
```

- A contract depends on `twodb-contract` only. `core` depends on neither the kernel, the contract nor `server`.
- Contracts are separate crates, so two plugins can call each other without depending on each other in a circle.
- Code used by several plugins belongs in `crates/`.

## Fixed rules

- **Rust only.** All plugins are compiled into the program that runs them. A plugin may start a helper program, but that is not a plugin.
- **Plugins are global.** Every plugin is available in every workspace. Only its data is separate per workspace.
- **Plugins trust each other** within one server. The compile-time checks prevent mistakes; they do not stop a harmful plugin.
- **Plugins so far:** [TwoRouter](../plugins/tworouter/README.md).
- **No sample plugins.** Tests define the small plugins they need themselves.

## Settings of the server

[.env.sample](../.env.sample) lists and explains them. [twodb-server](twodb-server/README.md) says how to start it.

## Tests

```sh
cargo test --workspace
```

On GitHub, a push to main and a release run only the tests of what has changed, and build only that. `python3 .github/affected.py --explain <commit> <base>` shows what it takes. If a test reads files of another crate, tell it at the top of that program.
