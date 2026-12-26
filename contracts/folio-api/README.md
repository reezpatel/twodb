# folio-api

What Folio offers: methods and their types. There are no tables here, because nothing is synced: Folio only works with a network.

- **Each method works in exactly one space,** the selected one. An id of another space gives `folio.not_found`, like one that does not exist.
- The caller chooses the ids of what it creates, so sending the same again is safe.
- A page and the row with its properties have the same id.
- `folio.page.write` and `folio.row.save` do not overwrite what somebody else changed meanwhile. They answer `Conflict` with the present state.
- `today` is the day where the user is, `2026-12-31`, as the server does not know their time zone. `2026-12-31 Asia/Kolkata` also says which day a time belongs to.

## Relations, rollups and formulas

- **A relation is two columns.** Whoever adds one gives the id of the other side in `other`, and the server makes that column too. Both show the same links, and are deleted and brought back together. Its cells are `Many` with ids of rows; their titles come with `titles`.
- Linked rows in the trash are missing in the cells and come back with the row. What a caller sends as `from` is what it was shown, without these.
- Rollups and formulas are calculated whenever they are read, and cannot be saved. `gives` in `ColumnInfo` says which filters, groups and totals fit: those of a column with this type.
- **A cell that cannot be calculated is `Problem`, with the reason,** and never just empty. Filters, sorting and groups by such a column are refused.
- `folio.formula.check` says while somebody writes what is wrong and where, or gives the results of three rows.

### The language of formulas

Columns are `{id}`, texts are between `"` or `'`, numbers are like `1200.5`. Names of functions can be written in any case.

| Group | |
|---|---|
| Calculate | `+ - * /`, `mod(a, b)`, `round(a, digits)`, `floor`, `ceil`, `abs`, `min(..)`, `max(..)` |
| Compare | `= != < <= > >=`, `and`, `or`, `not`, `if(condition, a, b)`, `empty(a)`, `true`, `false` |
| Text | `concat(..)` of anything, `lower`, `upper`, `length`, `contains(text, part)`, `replace(text, from, to)`, `left(text, n)`, `right(text, n)`, `trim` |
| Days | `today()`, `now()`, `dateadd(day, n, "days")`, `datebetween(later, earlier, "days")`, `year`, `month`, `day`, `weekday` (Monday is 1), `formatdate(day, "D MMMM YYYY")` |

- An empty cell makes a calculation empty, and so does a division by 0. `concat`, `min` and `max` leave empty ones out.
- Units are years, months, weeks, days, hours and minutes; the last two only for times. 31 January and a month is 28 February.
- Choices, people, files and linked rows are their names here, with commas between them.
- Texts are compared without capitals and accents, as in filters.

## Own SQL

`folio.sql.run` takes one `SELECT` over the databases of the space.

- **Each database has the name in `sql_name`,** and so has each column. "All pages" is `all_pages`. Every database has `id` and `name` too.
- Choices, people and linked rows are their names, with commas between them. Checkboxes are 0 and 1, days `2026-12-31`, times `2026-12-31 18:30` where the user is. Columns with files are missing.
- For several values in a cell there is one more table: `tasks_tags(row, value)`, or `tasks_project(row, other)` for a relation, with ids.
- `:today` is the day of the user.
- At most 1,000 rows (`more` says that there are others) and 2 seconds (`folio.sql_slow`).
- `folio.sql` is a mistake in the query, often with its place in `data.at`. `folio.sql_forbidden` is what is not allowed, `folio.busy` that others are asking.

## Templates

`{{today}}` and `{{me}}` in titles and texts of a template are replaced when something is made from it, with `folio.page.copy` or `from` in `NewRow`. The day is written `2026-12-31`.

## Export

`folio.export.start` with an id that the caller chooses, then `folio.export.get` every second or two until it is `Ready` or `Failed`.

- A page is Markdown, a database a CSV, and with `below` it is a ZIP. With `view`, a CSV has what this view shows.
- The link is only for who asked. Ask for it again when it is used, as it expires; after a day the export is gone.

## The content of a block

`content` is a JSON object. The server refuses fields and kinds that are not listed here (`folio.block`).

| `kind` | `content` |
|---|---|
| `text`, `bullet`, `number`, `toggle`, `quote` | `{"text": [..]}` |
| `heading` | `{"text": [..], "level": 1}`, 1 to 3 |
| `todo` | `{"text": [..], "done": false}` |
| `callout` | `{"text": [..], "icon": "💡"}` |
| `code` | `{"code": "let a = 1;", "language": "rust"}`; the language may be empty |
| `divider` | `{}` |
| `image`, `file` | `{"file": "<id of folio.file.add>", "name": "a.png"}`; an image may have `"width"` in percent, 10 to 100 |
| `page` | `{"page": "<id>"}`, a link that takes the whole line |
| `database` | `{"database": "<id>", "view": "<id>"}`; `view` may be missing |
| `sql` | `{"sql": "SELECT ..", "title": ""}` |

`text` is a list of pieces:

| Piece | |
|---|---|
| `{"text": "Hello ", "marks": ["bold"]}` | `marks` may be missing. `bold`, `italic`, `underline`, `strike`, `code`, each once |
| `{"text": "a site", "link": "https://.."}` | `http`, `https`, `mailto` or `tel` |
| `{"page": "<id>"}` | A link to a page. Its title is not saved, it comes with `titles` |
| `{"break": true}` | A new line inside the block |

- Pieces with the same marks next to each other are joined, and empty ones left out. So the same text always is the same JSON.
- Points of a list, and what is in a toggle, are blocks after it with a larger `depth`. A block may be at most one deeper than the one before; if it is deeper after a change of somebody else, it is shown one deeper.
- Whether a toggle is open is not saved.
- `place` is a text that is sorted by its bytes. The caller makes one between two others, as in `tacktick_core::order`. With equal ones the id decides.
