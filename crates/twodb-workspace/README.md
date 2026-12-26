# twodb-workspace

The database file of each workspace, with its members and spaces. The kernel uses it; plugins do not.

```rust
use twodb_contract::{Id, UserId};
use twodb_workspace::{Keys, Tables, Workspaces};

# async fn example(folder: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
let all = Workspaces::open(folder, Tables::default(), Keys::default())?; // those of all plugins
let asha: UserId = Id::new();
let home = all.create("Home", asha).await?;
let work = home.create_space(asha, "Work").await?;
home.check(Some(asha), &[work], true).await?; // may she use this space?
# Ok(())
# }
# let folder = tempfile::tempdir().unwrap();
# tokio::runtime::Runtime::new().unwrap().block_on(example(folder.path())).unwrap();
```

## Files

```text
<folder>/lock                       held while the server runs
<folder>/shared.sqlite              values of plugins for the whole server
<folder>/<workspace id>/db.sqlite   everything of one workspace
```

- **One file per workspace.** Backups stay simple, and one transaction can cover all tables of a workspace.
- **Only one server** can use a folder. A second one does not start.
- Files are opened when needed. About 64 stay open; those not used for the longest time are closed.
- New and deleted workspaces are renamed as a whole folder, so a half-made one is never seen. Leftovers (`.tmp-..`) are removed at the next start.
- Tables are created and extended when a file is opened, and migrations run. If that fails, the workspace cannot be used and the reason is in the log; others keep working.

## Transactions

`workspace.transaction(|db| ..)` is the only way to the data. If the function fails or crashes, nothing is saved.

- **One at a time per workspace.** Do nothing slow in it, such as a request to another server. Workspaces do not wait for each other.
- It runs to the end even if the caller stops waiting.

## Reading beside the transactions

`workspace.read(|db| ..)` uses a second connection that can only read. It never waits for a transaction, and none waits for it.

- It sees everything that was saved before, and one state from beginning to end.
- At most 4 at once for each workspace. Queries end with an error after 30 seconds, when the caller stops waiting, and when the workspace is deleted.
- These connections are closed before the file is closed or deleted. A file is not closed while somebody reads.
- SQLite cannot shorten the WAL file while somebody reads. If it gets larger than 64 MB, each new reader first tries to cut it back, and waits up to 3 seconds for the others. If that fails, nobody tries again for a minute.

## SQL of users

`workspace.foreign_sql(plugin, query)` runs one `SELECT` that a user wrote. The same file has private data of all plugins, so there are three locks that look at different things (`src/foreign.rs`):

| Lock | Looks at | Refuses |
|---|---|---|
| Text | Every word of the query | Names of all tables that were not given, also those below the views |
| List | What SQLite asks for while it prepares the query | Other tables, all functions that are not on a list, everything but `SELECT` |
| Program | The finished program (`EXPLAIN`) | Opening pages of other tables or indexes, and every step that is not on a list |

- **SQLite does not ask about a table of which only the columns that join are used** (`NATURAL JOIN`, `USING`). So the list alone is not enough. Text and program each hold alone.
- Nothing can be written: the file is opened for reading, `query_only` is on, and list and program refuse it.
- Each query has a new connection with one open transaction, so nothing changes between the check and running it. A program that SQLite prepared again is an error.
- The tables given may have nothing private. By name the user reaches only the views, but by time or by errors he can learn about rows that a view leaves out.
- SQLite looks at the clock only between steps. So a query with many functions or copies gets less room for each value, and `instr`, `replace` and `trim` are own versions that need one pass.
- **What is sorted goes to files in the temporary folder.** In tests, one query wrote about 1 GB in 0.7 seconds. The files are gone when it ends, but the disk needs room.

Tests: `src/foreign_tests.rs` runs each attack on two files that differ only in the tables of others. Every difference between the replies is a leak. **After an update of SQLite, run it with more random queries:** `QUERIES=200000 SEED=7 cargo test --release -p twodb-workspace random_queries`.

## Who may do what

| Action | Who |
|---|---|
| Rename the workspace, hand it over | Owner |
| Create, rename or delete a space | Owner |
| Remove a member | Owner |
| Add a member | Every member |
| Leave | Every member; the owner must hand over first |

- Plugins are told with `MemberAdded` and `MemberRemoved`, in the same transaction. The owner of a new workspace counts as added.
- There is always exactly one owner. A new workspace has its owner as the only member, and a space called "General".
- Two spaces cannot have the same name, also not with different capitals.
- What a member made stays when they leave. Their notifications end.
- `delete` does not ask who wants it. The caller must check that.
- Strangers get `workspace.not_found`, as if the workspace did not exist.

## Deleting a space

`delete_space` also deletes what is in the space. There is no trash; only a backup brings it back. `delete_space_preview` says before how much that is, per table.

| Row | What happens |
|---|---|
| Only in this space | Deleted, with its children and files |
| Also in another space | Stays, and only loses this space |
| In a table without spaces | Nothing |

- The space is gone at once. Its rows follow in steps of 200, after every plugin that listens to `SpaceDeleting` has cleaned up.
- If such a clean-up keeps failing, the rows stay and `failed_jobs` shows why. `retry_job` tries again; `drop_failed_job` goes on without it.
- If the server stops, `finish_deleting` goes on; the kernel calls it in its clean-up.
- Private rows of other members are deleted too. They are counted in the preview.
- The checks of plugins cannot stop it.
- The last space cannot be deleted.

A row that an app added offline to a space that was deleted meanwhile is refused (`scope.space_not_found`), unless it is also in another space. The user can be told.

## Sync

`workspace.sync(user, request, follow)` answers one request of an app. The kernel calls it and passes the checks of the plugins as `follow`.

- Strangers and disabled users get `workspace.not_found`.
- Tables of plugins that are switched off wait on the device.
- If a plugin's own code fails, its tables wait for this user for 10 minutes. Everything else syncs.
- `Workspaces::mark_restored(folder)` is for after a backup was put back, while no server runs.

## The kernel's tables

`kernel__workspace`, `kernel__member` and `kernel__space` are synced, so apps have them offline. Edits from devices are always refused.

Not synced: `_kernel_migration`, `_kernel_kv` (key-value stores), `_kernel_file` (which file belongs to which row), `_kernel_deleting`, `_kernel_job` (jobs and events) and `_kernel_schedule`. Triggers keep `_kernel_file` up to date, so it does not matter who changes a row.

## Tables of plugins

`Tables` turns the `#[table]` settings into a `db-sync` schema, so a device gets exactly the rows its user may see.

| `visible` | In `db-sync` |
|---|---|
| `workspace` | No scope |
| `owner` | Scope `user` |
| `members` | A scope of its own, granted by the member table. `insert_if` lets the first member in |
| `parent` | `.parent(..)` |
| `server` | Not in the schema |

The server uses the same rules as SQL conditions (`TableInfo::visible_sql`). **If you change one side, change the other.** Tests: `tests/tables.rs` for devices, `twodb-kernel/tests/data.rs` for the server.

**Indexes** are made when a file is opened, and those that are no longer in the settings are dropped. `db-sync` does not know them. The `owner`, `parent` and `members` columns always have one of their own, as devices get their rows page by page through it.

**Search:** `_kernel__search_<table>` is an FTS5 table without the text (`contentless_delete`). Its `rowid` is the `_id` of the row, or the `rowid` if the table is not synced. Triggers on all tables it uses keep it up to date. It is made again if its settings or triggers are not the expected ones, e.g. after an older version of the server ran.

**Made while the server runs:** tables called `<plugin>__t_<number>` belong to the plugin alone. Opening a file leaves them as they are.

Tables that stay on the server are ordinary SQLite tables. `_kernel_migration` remembers how many migrations of each plugin have run. Going back to an older plugin version is refused if a migration has run since.
