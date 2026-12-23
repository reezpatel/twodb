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

## Who may do what

| Action | Who |
|---|---|
| Rename the workspace, hand it over | Owner |
| Create or rename a space | Owner |
| Remove a member | Owner |
| Add a member | Every member |
| Leave | Every member; the owner must hand over first |

- There is always exactly one owner. A new workspace has its owner as the only member, and a space called "General".
- Two spaces cannot have the same name, also not with different capitals.
- What a member made stays when they leave.
- `delete` does not ask who wants it. The caller must check that.
- Strangers get `workspace.not_found`, as if the workspace did not exist.

## The kernel's tables

`kernel__workspace`, `kernel__member` and `kernel__space` are synced, so apps have them offline. Edits from devices are always refused.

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

Tables that stay on the server are ordinary SQLite tables. `_kernel_migration` remembers how many migrations of each plugin have run. Going back to an older plugin version is refused if a migration has run since.
