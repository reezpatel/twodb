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
- a search uses a table that other people may see, or one that is not registered,
- an SQL function has a name that does not start with the id of the plugin,
- a plugin uses `kv.encrypted`, `kv.server` or `push` and there is no master key,
- a plugin uses `blob` and there is no storage for files, unless `files_are_optional` names it,
- another server already uses the folder.

## Ways in

| Way | For | Reaches | User |
|---|---|---|---|
| `call_from_outside` | Apps, scripts, API keys | Public methods | Always |
| `stream_from_outside` | The same | Public methods with `stream` | Always |
| `sync` | Apps, for their offline tables | Synced tables | Always |
| `sync_limited` | Programs with a key that has limits | Synced tables of the plugins in the limits; changes only those named there | Always |
| `cx.call` in a plugin | Other plugins | All methods of plugins in `requires` | That of the caller |
| `call_inside` | The server's own work | All methods | Optional |

**The program must check the sign-in before `call_from_outside`, `stream_from_outside`, `sync` and `sync_limited`.** The kernel trusts the user it is given.

## What each call gets

- **Internal methods look missing** from outside. The answer is the same as for a name that does not exist.
- **Workspace, member and spaces must exist.** Strangers get `workspace.not_found`, as for a workspace that does not exist; unknown spaces give `scope.space_not_found`. This also applies to `call_inside`.
- **The number of spaces is checked** before the method runs: `scope.space_required`, `scope.single_space_only`.
- **Without a user**, only methods marked `allow_system` run. All others give `user_required`.
- **Methods for some people only.** `only` and `interactive_only` look at who started the chain of calls, not at the last plugin in it. `SignedIn::SuperAdmin` is for a user who has an account session and is super admin; the program must check both.
- **Disabled users** are strangers in every workspace, and their jobs are given up.
- **A crash stays in its call.** The caller gets `internal`; the reason goes to the log only.
- **Time limit:** 60 seconds for a call from outside with everything it calls, or as set with `time_limit`. If the caller goes away, the work stops.
- **A method that streams** has no limit as a whole. It ends if there is no new piece, or nobody takes one, for 5 minutes.
- **Circles end** after 32 calls inside each other.

## The master key

`.master_key(text.parse()?)` takes 64 hex digits (32 random bytes). It encrypts the values of `cx.encrypted_kv()` with XChaCha20-Poly1305.

- It is not in the database. **Keep a copy apart from the backups:** without it, stored passwords and tokens are lost and users must connect their accounts again.
- Each value is tied to its workspace, plugin and key, so a copied row cannot be read elsewhere.
- **To change it:** start with the new `.master_key(..)` and the previous one as `.old_master_key(..)`. Each workspace is encrypted again when it is opened. After `kernel.workspaces().renew_secrets()` the old one is no longer needed, except for older backups.
- It protects a stolen database file or backup. It does not protect against somebody who controls the running server.

## Names of users

The kernel knows only ids. `kernel.workspaces().set_user_names(..)` tells it the names that `cx.members()` gives; [twodb-identity](../twodb-identity/README.md) does it. A name it does not know is empty.

## Files

`.files(S3::new(config)?)` says where files are kept, see [twodb-files](../twodb-files/README.md). `.file_limits(..)` changes the limits: 2 GB per file by default, and none for all files of a workspace together. A workspace can have its own: `workspace.set_file_limit(..)`. Links that were given out count as well, so many uploads at once cannot get past it.

## Notifications

`cx.push` of a plugin reaches closed browsers. `add_push` keeps the address of a browser, for one user and plugin; `push_key` is what a browser needs to make one.

- The key of the server is made when it is first needed, and kept encrypted in `shared.sqlite`. **If that file is lost, everybody has to allow notifications again.**
- An address that the service calls gone is forgotten, as are those of somebody who leaves the workspace. A user has at most 20 browsers for each plugin; the one not opened for longest goes first.
- If the service has a problem, it is asked twice more within 5 seconds. Then this notification is lost, and the log says why.
- `.contact("https://..")` is the address that the services get to see. In tests, `.record_pushes()` keeps notifications for `pushed()` instead of sending them.

## Work in the background

**The program must call `kernel.run(stop)`.** Without it, no jobs, events, schedules or workers run. It ends when the future `stop` is done: running jobs then have 20 seconds, and are otherwise done again at the next start.

- Jobs and events are rows in the database of the workspace (`_kernel_job`), so they survive a crash. Every try counts, so a job that brings the server down is given up too.
- `.jobs_at_once(8)` over all workspaces. Workspaces take turns, so a busy one does not hold up the others.
- `.time_zone("Europe/Berlin")` is for schedules at fixed times. The default is UTC.
- Only workspaces with something to do are opened.

| Need | Use |
|---|---|
| See what was given up, and why | `workspace.failed_jobs()` |
| Try one again | `workspace.retry_job(id)` |
| Remove one for good | `workspace.drop_failed_job(id)` |

## Switching a plugin off

`kernel.set_plugin_enabled("example", false)` is for the whole server and lasts until it is switched on again.

- Its methods give `plugin_disabled`. Its jobs, events and schedules wait; its workers stop. What is running is finished.
- Its data stays. Its synced tables wait on the devices, which keep their edits.
- Not possible while another plugin that requires it is on (`plugin.needed`). `kernel.plugins()` lists all.

## Clean-up

`run` calls `kernel.clean_up()` every hour. It

- finishes deleting spaces, if the server was stopped in between,
- removes files whose row was deleted 30 days ago, and those of workspaces deleted 30 days ago,
- closes uploads a day after their link ended. If the file never arrived, it no longer counts towards the limit,
- forgets changes older than 30 days. Devices that were away for longer download everything again, and keep their unsent edits,
- forgets finished jobs after 7 days and failed ones after 30.

## Backups

After putting a backup back, run `twodb restored` before the server starts. Otherwise devices may miss changes.

To make one, copy the database first, then the files. Files never change, and deleted ones stay for 30 days, so every file the database knows is still there. Keep the master key apart from both.

## Tests

`tests/common` has two made-up plugins. `tests/wrong` has code that must not compile, with the message expected from the compiler. After changing a message on purpose:

```sh
TRYBUILD=overwrite cargo test -p twodb-kernel --test wrong
```
