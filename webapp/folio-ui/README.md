# @twodb/folio-ui

All screens of Folio, in exactly one space. They know neither the browser nor Tauri: everything comes through the `Host` in [`src/host.ts`](src/host.ts).

```tsx
<QueryClientProvider client={client}>
  <BrowserRouter basename="/folio">
    <Folio key={space.id} host={host} me={me} space={space} base={`/${space.id}`} above={picker} />
  </BrowserRouter>
</QueryClientProvider>
```

- `host` has to stay the same object while the space is the same. For another one, give another `key`.
- `hasUnsaved()` says whether something was written that is only on this page. `save()` saves it, and gives false if that did not work. Ask before the page goes away.
- It only works with a network. Without one, what is written stays in memory and is saved later.

| Folder | What |
|---|---|
| `src/page` | A page, its history, and what is drawn inside of a text, such as the result of an own SQL query |
| `src/db` | Databases: their five views, columns with relations, rollups and formulas, filters, rows, and the properties of a page |
| `src/parts` | The menu with the tree, the menu of a page, exports, the help, and what all screens share |
| `src/lib` | Everything without React, with its tests |
| `src/api` | Generated: `UPDATE=1 cargo test -p twodb-server --test types` |

## Saving

`PageStore` in `src/lib/page.ts` knows for each block what the server had last.

- What differs from that is one's own, and is saved 0.6 seconds after the last key, at the latest after 3.
- What others change comes in at once, but never over something of one's own. Then both versions are shown, and nothing of this block is saved until the user has chosen.
- Text that went from one block into another is saved together or not at all.
- After a request without an answer, the page is read again before anything else is sent, as the request may have arrived.
- A page that is left stays in memory until everything is saved. If that does not work, a line at the top says so.

Title and icon have no versions: the last one who writes wins.

## Databases

`Table` in `src/lib/table.ts` is all that is done with the rows of one database, for every screen that shows them.

- A change is shown at once and saved one after the other, each cell with the value that the user saw when they began. If somebody else was faster, nothing is overwritten: both values are shown and the user chooses.
- `RowList` in `src/lib/rows.ts` reads a list page by page. News read only the pages again that are on the screen. The row with the keyboard stays where it is, also if it does not fit the filter any more.
- Changes of a view are saved a moment later by `ViewSaver`. Views belong to everybody.
- Pasting is all or nothing: if one text cannot be a value, nothing is written.
- The database of a page has the same id as the page, because `folio.page.get` does not say which database a page is. One that was made in another way cannot be opened.

## Relations, rollups and formulas

- `likeOf(column)` in `src/lib/cells.ts` is the type a column behaves like: for a rollup or formula that of its result (`gives`). Filters, groups, totals and order ask for this, never for the type itself. A formula that is wrong gives nothing: it only has the total "Rows".
- `isFixed(column)` says that nobody can write in it here.
- A cell with a `Problem` is never drawn as an empty one. It says why there is no value.
- A formula is saved with `{id}` and written with `{Name}`. Blocks changes one into the other. While it is written, the server checks it and calculates the first three rows; a mistake is marked at the place the server names.
- For a new relation the app chooses the id of the column on the other side too. The server makes both.

## Own SQL

A block of the kind `sql` keeps `{ sql, title }`. It runs when the page is shown and with its button, not while it is written. Values come as text and numbers; the names in SQL are `sql_name` of databases and columns.

## Exports

`Exports` in `src/lib/exports.ts` asks how far an export is, also after its dialog was closed. Then a line at the top opens it again. The link for the download expires, so it is asked for at each press. After loading the page again, exports that were running are forgotten.

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- Everything that can be dragged can also be done with a menu and with keys.
- It keeps nothing outside of memory, besides the page that was open last.

