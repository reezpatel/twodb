# folio-core

The rules of Folio that need neither kernel nor database. The plugin is in [folio](../server/README.md), the types are in [folio-api](../../../contracts/folio-api/README.md).

| Module | Contains |
|---|---|
| `block` | Checks what is in a block and brings it into its only form; its links and its text; links of a copy |
| `write` | What a group of changes does to a page: all of it, or nothing and the reason. Also restoring an old state |
| `cell` | What is in a cell of each type, and turning it into another type |
| `day` | Days, times, and periods in the time zone of the user |
| `view` | Checks the settings of a view, and leaves out what is gone |
| `query` | The SQL for filters, sorting, groups and totals. Values are always bound, and names are numbers |
| `formula` | Reads the text of a formula. The language is in [folio-api](../../../contracts/folio-api/README.md#the-language-of-formulas) |
| `make` | Turns formulas and rollups into SQL, also in each other and over other databases |
| `functions` | The functions that this SQL uses, for the plugin to register |
| `own` | Own SQL of users: the views behind the names they write, and what they may not write |
| `markdown` | A page as Markdown, with its properties as YAML |
| `csv`, `zip`, `names` | The files of an export: lines of a CSV, a ZIP written piece by piece, and safe names |
| `text` | A key for comparing texts, the words somebody looks for, and the line in which they are |
| `pack` | Compresses the blocks of a version |
| `order` | Places in a list, from [twodb-order](../../../crates/twodb-order/README.md) |

At the top are limits, errors, and checks for titles, icons, file names and places.

## Blocks

Everything in a block comes from outside, so nothing is believed:

- Unknown kinds, unknown fields and wrong types are refused (`folio.block`). What is too large gives `folio.limit`.
- A link starts with `http://`, `https://`, `mailto:` or `tel:`, and has no spaces or control characters, because browsers leave those out before they look at it.
- The same text always is the same JSON. So two equal contents can be compared.

| What | Limit |
|---|---|
| Blocks of a page | 5,000 |
| All content of a page | 5 MB |
| Text of a block | 100 KB, 300 KB with marks and links |
| Title | 1,000 letters |

A page that is over a limit can still be made smaller.

## Saving

`write::group` gets the blocks of a page and the changes, and says what to do.

- **Whoever got no reply sends the same again.** What is like that already is `Saved` and changes nothing.
- If somebody else changed one of the blocks, nothing of the group is saved, and `Conflict` has all blocks that it names, as they are now.
- Moving needs no version and does not change it.
- Versions count for the whole page and only grow. So an old edit never fits a block that was deleted and made again.
- What a block refers to must exist, unless the page refers to it already: a paragraph with a link to a page that is gone can still be changed.

## Formulas and rollups

- **A formula is an own small language, not SQL.** Each function has fixed SQL, so a formula can do nothing else. The type of the result is known when it is saved.
- What a user wrote never gets into the SQL: there is a mark for each value, and `Sql::finish` binds them. The caller has to use it for every statement.
- A rollup is a small query inside the large one. A formula in a formula is put into it.
- So there are limits: 10 calculated columns in a row, 100 KB of SQL for one of them, 60 brackets in each other. SQLite takes at most 1,000 steps in each other, so `make` counts these.
- Columns that need each other are found by making them, also over rollups and other databases.
- What cannot be made has a sentence for the user (`Why`). Cells then show it.
- Rollups look at the clock (`folio_in_time`) and stop after 10 seconds.

## Own SQL

- **A view shows a database as the user knows it:** names instead of ids, no templates, nothing from the trash. `Asked` finds the words of the query, so only what it names is made.
- A view takes no parameters, so its values are in a table that exists only for this query (`_values`). No text of a user gets into the SQL of a view.
- Words with `__` and our own functions (`folio_..`) are refused before the query runs. The framework has the locks that count; this is one more.

## Templates

`block::fill_in` replaces `{{today}}` and `{{me}}` in the pieces of a text. Code, links and marks stay as they are, and a name is only ever text.

## Export

- **Nothing in a title is trusted.** Names lead out of no folder, can be saved on Windows and a Mac, and no two of them are the same there. A path over 1,000 bytes goes into the folder `More`.
- In a CSV, a text that starts with `=`, `+`, `-` or `@` gets a `'` before it, or a spreadsheet would run it. Numbers stay numbers.
- Each block is one line of Markdown, except code and tables. What Markdown does not know is HTML, or what is closest: a toggle is a point of a list.
- The ZIP is written into a file and never kept in memory. Files in it are not over 4 GB, but there may be more than 65,535.

## Tests

`cargo test -p folio-core`. Exports are read again with programs that others have written (`zip`, `csv`, `serde_yaml`, `pulldown-cmark`).
