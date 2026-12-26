# folio

The Folio plugin on the server: pages in spaces. What it offers is in [folio-api](../../../contracts/folio-api/README.md), its rules without a database are in [folio-core](../core/README.md).

All methods of the contract are built.

| File | Contains |
|---|---|
| `here` | One space, and the only way to anything in it |
| `tables` | All tables. None is synced |
| `pages` | The tree, favourites, links to a page |
| `databases` | Databases and their views |
| `columns` | Adding, converting, deleting, and undoing that |
| `rows` | Lists, groups, saving |
| `table` | A database as it is now: its columns, and reading rows |
| `store` | The only place that writes rows |
| `links` | Relations: both sides, their pairs, and which databases show something of another |
| `calc` | Rollups and formulas: checking them, and their results |
| `sql` | Own SQL |
| `write` | Text, history |
| `trash` | Deleting and bringing back |
| `copy` | Copying with everything below, and making something from a template |
| `export` | Markdown, CSV and ZIP. `tree` finds the pages, `content` reads and writes them, `out` is the file on the disk |
| `files` | Files of blocks |
| `search` | |
| `live` | What open windows are told |
| `upkeep` | What happens by itself |

## Spaces are closed

**A method works in one space and knows nothing of others.** `tx.get` finds rows of every space, and lists of blocks are not filtered. So:

- Every id from outside goes through `Here::in_space`, also those inside of a request: parents, targets of links, files. One of another space gives the same error as one that does not exist.
- Lists have `home_id` in their condition. Everything hangs below one `HomeRow` for each space.
- `tests/plugin/spaces.rs` goes through all methods of the contract, and tries each id in each request with one of another space. A new method fails there until it has a request.

## Databases

- **Each database is a table of SQLite**, `folio__t_<number>`, with a column `c_<number>` for each of its own. Cells with several values (choices, people, files) are pairs in a table of their own, `(row, value)`. No number is ever used twice.
- **Ordinary pages are rows too**, of the database "All pages" of their space. So every page can have properties.
- A row becomes a page when somebody opens it. Until then it has no `PageRow`.
- What belongs to a row is in several tables: the row, the pairs, the uses of files, the page, and the text for the search. Only `store` writes them, and `structure_fits` in the tests compares them.
- Lists and groups are read beside the transaction, so a slow one holds up nobody who writes. The next page of a list starts after the values of the last row, not at a number, so nothing is skipped when others write meanwhile.
- **Saving cells:** each says what the user saw. If somebody else changed one of them, nothing is saved, and `Conflict` has the rows as they are now. Different cells of a row do not disturb each other.

### Changing a column

- Converting writes the new values into a new place and leaves the old ones. Undoing only means to look there again. That works for 30 days, then the old values are removed.
- `folio.column.preview` says how many values would be lost, with examples. The change gets this number as `agreed`; if more would be lost by then, it does nothing and gives `folio.more_lost`.
- A database can have 1,000 columns in its life, also counting those that are gone.

### Relations

- **Both sides are columns, and share one table with the pairs,** `folio__t_<number>(row, other)`. So they are always equal. The rows of the column with the smaller id are in `row`.
- Pairs with a row in the trash stay, but are not shown. Where only one row can be linked, a new one takes the place of one in the trash. Templates do not count on the other side.
- If one side is converted, the other counts as deleted until that is undone. For good, both go at once, with everything that could be undone.
- In a copied page tree, the copies are linked with each other. A database that is copied alone stays linked with the same rows, so the other database gets one more column.

### Rollups and formulas

- Nothing calculated is saved. A transaction only makes and checks the SQL; **results are read beside it**, as they can take long. After 10 seconds a list ends with `folio.slow`.
- A formula or rollup is refused if it has a mistake (`folio.formula`, `folio.value`), closes a circle (`folio.circle`), or gets too large, also for others that use it (`folio.limit`).
- **A column can always be deleted or converted.** The preview names what uses it, also in other databases. Cells that need it then show a problem, and are right again when it comes back.
- A change in a database is also told for those linked with it, and further on where a rollup shows something calculated. Each is told once.

### Own SQL

- **The framework runs the query** (`cx.foreign_sql`), on a connection that can only read, with its list of allowed tables and its limits. The plugin gives it views, and the numbers of the tables behind them. These are only tables of this space, and never one that several spaces share.
- So names of choices and people are put into tables that exist only for this query.
- Only databases that the query names are made. Rollups and formulas too, except with `*`.
- **Errors use the words of the user** and say nothing about other tables: one of another plugin gets the same answer as one that nobody has.
- A calculated column with a problem never looks empty. If the query names it, it is refused with the reason; with `*`, its cells are a `Problem`.
- `TWODB_FOLIO_SQL=off` switches own SQL off.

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

**Templates:** what is made from one gets the day and the name of the user for `{{today}}` and `{{me}}`, in titles and texts of all pages below. A template inside of it keeps its marks, and so does an ordinary copy. If a text gets too long by that, it stays as it is.

## Export

- **It always is a job,** `folio.export`. It writes into a file on the disk without a name, and from there into the storage. So memory stays small, and a server that stops leaves nothing behind.
- If it is interrupted, it starts again from the beginning, at most 3 times. After 15 minutes without progress it counts as failed.
- It reads in small steps and holds up nobody who writes. So what changes meanwhile may be in it or not.
- At most 2 GB, or less if the server takes only smaller files. Attached files that do not fit are named in `left_out`; pages and databases are always in it.
- Only who asked gets the link, for one day. `clean` then removes the file.
- One person can have 3 at the same time.

| In a ZIP | |
|---|---|
| `Page.md`, `Page/` | A page, and what is below it with its files |
| `Tasks.csv`, `Tasks/` | A database. In the folder are files of its cells, and rows that have a text or something below |

## Files

A file belongs to the page it was sent to, but its block can be pasted into another page. `FileUseRow` knows each block and version that has it. If the first page is deleted, the file goes to another one that uses it.

## Search

Pages with all words in the title come first, then those with them anywhere, the newest of each first. The last word may be unfinished. Not pages in the trash or half copied.

## Live updates

`folio.live` says what to load again. News reach all windows of a user, so each carries its space, and the stream leaves out those of others. Every 20 seconds it says that it is still there. It ends with `folio.not_found` when the space is deleted or the user leaves the workspace.

## What happens by itself

| Name | When | Does |
|---|---|---|
| `clean` | Every night | Removes what is in the trash for 30 days, versions after 30 days, files older than a week that no block and no version has, exports after a day, copies that were given up, and tables without a database |
| `folio.clean` | After deleting for good, and every night | Takes deleted pages apart, 200 rows at a time |
| `folio.copy` | Large copies | |
| `folio.export` | Each export | |

When a space is deleted, its rows are removed in the same small steps.

## Tests

`cargo test -p folio`. More rounds of what happens by chance: `ROUNDS=200 cargo test -p folio random`, and the same with `chance`. Exports are read again with `zip`, `csv` and `serde_yaml`. The times with 20,000 pages, 5,000 blocks and 100,000 rows: `cargo test -p folio speed -- --nocapture`.
