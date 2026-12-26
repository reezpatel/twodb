# @twodb/unpack-ui

Responsive React inventory UI for `/unpack`: item list/details/editor, location tree/details/editor, archived/restore, additive quantities, multi-photo upload/gallery/reorder and manual barcode/QR lookup.

## Host integration

The package uses the existing app-kit `Host` and generated types in `src/api/unpack.ts`. `inventoryData(host)` keeps the screens independent from transport details. Quantity always calls `unpack.item.quantity` with a delta; it never submits a stale replacement total. Ordinary edits call `unpack.item.save` and the current server adapter preserves the latest quantity.

Photo integration uses the existing kernel methods directly: `unpack__item_photo` keys are `[item_id, photo_id]`; `kernel.file.upload_link` → direct `PUT` via `Host.sendFile` → `kernel.file.finish`. Downloads request `small` for thumbnails, `large` for the gallery and `null` only for explicit original download.

Temporary `File`s and object URLs are memory-only and revoked on removal/unmount. No inventory or upload queue is persisted in browser storage. Web code entry is manual only; no camera permission or external product lookup is used.

### Contract note

The supplied plan's `04-methods.md` originally specified no custom Unpack RPC methods and a shared checked table interface. During implementation, the concurrent contract/server work added `unpack.inventory`, save/archive/quantity/photo/code methods; these UI types and the adapter follow that current contract so the web host works now. If the server is brought back to the original no-RPC design, replace only this adapter with the shared checked-table connection.

## Development

```sh
pnpm --filter @twodb/unpack-ui check
pnpm --filter @twodb/unpack-ui test
```

The package needs a React Router and TanStack `QueryClientProvider`, normally supplied by `startWebsite`.

The test command runs nine domain tests and a React/jsdom regression for the first selected photo,
including metadata creation, upload-link acquisition, byte upload and finish-upload ordering. The
Vite server has no file watcher and is closed explicitly so the test exits cleanly. Production web
file APIs require an interactive browser session; an API key cannot substitute for that acceptance.
