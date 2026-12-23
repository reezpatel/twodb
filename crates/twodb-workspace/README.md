# twodb-workspace

The database file of each workspace, with its members and spaces. The kernel uses it; plugins do not.

```rust
use db_sync::Schema;
use twodb_contract::{Id, UserId};
use twodb_workspace::Workspaces;

# async fn example(folder: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
let all = Workspaces::open(folder, Schema::new())?; // the synced tables of all plugins
let asha: UserId = Id::new();
let home = all.create("Home", asha).await?;
let work = home.create_space(asha, "Work").await?;
home.check(Some(asha), &[work]).await?; // may she use this space?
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
- Tables are created and extended when a file is opened.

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
