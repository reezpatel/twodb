# folio-api

What Folio offers: methods and their types. There are no tables here, because nothing is synced: Folio only works with a network.

- **Each method works in exactly one space,** the selected one. An id of another space gives `folio.not_found`, like one that does not exist.
- The caller chooses the ids of what it creates, so sending the same again is safe.
- A page and the row with its properties have the same id.
- `folio.page.write` and `folio.row.save` do not overwrite what somebody else changed meanwhile. They answer `Conflict` with the present state.
- `today` is the day where the user is, `2026-12-31`, as the server does not know their time zone.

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
