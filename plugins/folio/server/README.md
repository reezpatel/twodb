# folio

The Folio plugin on the server: pages in spaces. What it offers is in [folio-api](../../../contracts/folio-api/README.md), its rules without a database are in [folio-core](../core/README.md).

**Built so far: pages.** Databases, properties, own SQL and export answer `folio.not_yet`; the list is in `src/later.rs`. A `cell` in `folio.file.add` gives the same.

| File | Contains |
|---|---|
| `here` | One space, and the only way to anything in it |
| `tables` | All tables. None is synced |
| `pages` | The tree, favourites, links to a page |
| `write` | Text, history |
| `trash` | Deleting and bringing back |
| `copy` | Copying with everything below |
| `files` | Files of blocks |
| `search` | |
| `live` | What open windows are told |
| `upkeep` | What happens by itself |
| `later` | Methods that are not built |

## Spaces are closed

**A method works in one space and knows nothing of others.** `tx.get` finds rows of every space, and lists of blocks are not filtered. So:

- Every id from outside goes through `Here::in_space`, also those inside of a request: parents, targets of links, files. One of another space gives the same error as one that does not exist.
- Lists have `home_id` in their condition. Everything hangs below one `HomeRow` for each space.
- `tests/plugin/spaces.rs` goes through all methods of the contract, and tries each id in each request with one of another space. A new method fails there until it has a request.

## Saving text

- Each group of `folio.page.write` is saved completely or not at all. See [folio-core](../core/README.md#saving).
- **History:** before a change, the page as it is becomes a version, if the newest is older than 10 minutes. Restoring makes one first, always. They are kept for 30 days.
- A block that went to another page meanwhile gets a new id when an old version is restored.

## Trash

- A page takes everything below with it, marked with its id in `trashed_with`. What was deleted earlier keeps its own mark, so it stays in the trash when the page comes back.
- If the page above is gone or in the trash, a page comes back at the top.
- `folio.page.delete` hides it at once. A job then removes the rows.
- SQLite must not use the index of `trashed_with` to look for pages without a mark, as that is nearly all. The `+` before the column stops it.

## Copying

- All pages of the copy are made in one step, marked as `copying`. Then each gets its text. The new ids are calculated from the old ones, so it can stop anywhere and go on. What is written on the old pages in between is copied too.
- Up to 200 pages and 200 blocks without files are copied before the method answers. The rest is the job `folio.copy`. Until it is done, the copy cannot be changed or found, only deleted.
- Files are copied too. If that is not possible, because a file is over 64 MB, never arrived, or there is no room left, both pages use the same one.
- A copy that has not got on for a day is deleted.

## Files

A file belongs to the page it was sent to, but its block can be pasted into another page. `FileUseRow` knows each block and version that has it. If the first page is deleted, the file goes to another one that uses it.

## Search

Pages with all words in the title come first, then those with them anywhere, the newest of each first. The last word may be unfinished. Not pages in the trash or half copied.

## Live updates

`folio.live` says what to load again. News reach all windows of a user, so each carries its space, and the stream leaves out those of others. Every 20 seconds it says that it is still there. It ends with `folio.not_found` when the space is deleted or the user leaves the workspace.

## What happens by itself

| Name | When | Does |
|---|---|---|
| `clean` | Every night | Removes what is in the trash for 30 days, versions after 30 days, files older than a week that no block and no version has, copies that were given up, and tables without a database |
| `folio.clean` | After deleting for good, and every night | Takes deleted pages apart, 200 rows at a time |
| `folio.copy` | Large copies | |

When a space is deleted, its rows are removed in the same small steps.

## Tests

`cargo test -p folio`. More rounds of random edits: `ROUNDS=200 cargo test -p folio random`. The times with 20,000 pages and 5,000 blocks: `cargo test -p folio speed -- --nocapture`.
