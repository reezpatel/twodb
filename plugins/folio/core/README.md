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

## Tests

`cargo test -p folio-core`
