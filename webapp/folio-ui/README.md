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
| `src/page` | A page, its history, and what is drawn inside of a text |
| `src/parts` | The menu with the tree, the menu of a page, and what all screens share |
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

## Rules

- Everything on the screen comes from [`blocks`](../../blocks/README.md), without own styles. If something is missing, add it there.
- Everything that can be dragged can also be done with a menu and with keys.
- It keeps nothing outside of memory, besides the page that was open last.

