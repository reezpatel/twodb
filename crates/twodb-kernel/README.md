# twodb-kernel

Runs the plugins and passes calls between them. Only the programs that host plugins use it: the server and the desktop app. Plugins use [twodb-sdk](../twodb-sdk/README.md).

```rust,ignore
let kernel = Kernel::server().plugin::<Example>().plugin::<Second>().start("data")?;
let home = kernel.workspaces().create("Home", asha).await?;
```

`start` takes the folder for the database files, see [twodb-workspace](../twodb-workspace/README.md).

`Kernel::desktop()` accepts only plugins that list the desktop in `hosts`; the wrong one does not compile. The order of the plugins does not matter.

## At start

The kernel refuses to start, and lists everything that is wrong, if

- a required plugin is missing or its contract has the wrong version,
- a method of a contract is not registered, or is registered twice,
- a plugin was added twice,
- a table needs another one that is not registered, or a member table is not described correctly,
- a plugin uses `kv.encrypted` and there is no master key,
- a plugin uses `blob` and there is no storage for files,
- another server already uses the folder.

## Ways in

| Way | For | Reaches | User |
|---|---|---|---|
| `call_from_outside` | Apps, scripts, API keys | Public methods | Always |
| `cx.call` in a plugin | Other plugins | All methods of plugins in `requires` | That of the caller |
| `call_inside` | The server's own work | All methods | Optional |

**The program must check the sign-in before `call_from_outside`.** The kernel trusts the user it is given.

## What each call gets

- **Internal methods look missing** from outside. The answer is the same as for a name that does not exist.
- **Workspace, member and spaces must exist.** Strangers get `workspace.not_found`, as for a workspace that does not exist; unknown spaces give `scope.space_not_found`. This also applies to `call_inside`.
- **The number of spaces is checked** before the method runs: `scope.space_required`, `scope.single_space_only`.
- **Without a user**, only methods marked `allow_system` run. All others give `user_required`.
- **A crash stays in its call.** The caller gets `internal`; the reason goes to the log only.
- **Time limit:** 60 seconds for a call from outside with everything it calls, or as set with `time_limit`. If the caller goes away, the work stops.
- **Circles end** after 32 calls inside each other.

## The master key

`.master_key(text.parse()?)` takes 64 hex digits (32 random bytes). It encrypts the values of `cx.encrypted_kv()` with XChaCha20-Poly1305.

- It is not in the database. **Keep a copy apart from the backups:** without it, stored passwords and tokens are lost and users must connect their accounts again.
- Each value is tied to its workspace, plugin and key, so a copied row cannot be read elsewhere.
- **To change it:** start with the new `.master_key(..)` and the previous one as `.old_master_key(..)`. Each workspace is encrypted again when it is opened. After `kernel.workspaces().renew_secrets()` the old one is no longer needed, except for older backups.
- It protects a stolen database file or backup. It does not protect against somebody who controls the running server.

## Files

`.files(S3::new(config)?)` says where files are kept, see [twodb-files](../twodb-files/README.md). `.file_limits(..)` changes the limits: 2 GB per file by default, and none for all files of a workspace together. A workspace can have its own: `workspace.set_file_limit(..)`. Links that were given out count as well, so many uploads at once cannot get past it.

## Clean-up

**The program must call `kernel.clean_up()` about once an hour.** It

- finishes deleting spaces, if the server was stopped in between,
- removes files whose row was deleted 30 days ago, and those of workspaces deleted 30 days ago,
- closes uploads a day after their link ended. If the file never arrived, it no longer counts towards the limit.

## Backups

Copy the database first, then the files. Files never change, and deleted ones stay for 30 days, so every file the database knows is still there. Keep the master key apart from both.

## Tests

`tests/common` has two made-up plugins. `tests/wrong` has code that must not compile, with the message expected from the compiler. After changing a message on purpose:

```sh
TRYBUILD=overwrite cargo test -p twodb-kernel --test wrong
```
