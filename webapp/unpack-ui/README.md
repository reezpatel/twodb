# @twodb/unpack-ui

Complete Blocks-based React inventory UI for Unpack. It restores Repack's dashboard/onboarding, item grid/table/search/filter/bulk move and print, rich item details/editor/photos/specs/tags/sourcing/favourites/stock/labels/history, nested places, label batches/print studio, camera/wedge scanning with undo, cursor-paged activity, CSV import/export, and archive/legacy code compatibility.

## Host integration

```tsx
<Unpack host={host} me={me} base="/w/workspace/unpack" />
```

The package exports `Unpack`, `Host`, `Methods`, `InventoryData`, `AREAS = ["items", "locations", "photos", "labels", "activity"]`, domain/print helpers, and photo preparation helpers. `inventoryData(host)` implements all inventory actions with typed `host.call` methods. Photo bytes alone use `host.sendFile`/`host.readFile`; no screen uses direct `fetch`.

The surrounding React Router and TanStack `QueryClientProvider` are used when present. At native root, a small popstate/history adapter is used instead of `BrowserRouter`. Both `/w/:id/unpack` and root mounts are tested. Hub registration is supplied separately by the integration owner.

## Routes

Canonical: `/`, `/items`, `/items/new`, `/items/:id`, `/items/:id/edit`, `/locations`, `/locations/new`, `/locations/:id`, `/locations/:id/edit`, `/labels`, `/labels/batch/:id`, `/labels/print`, `/activity`, `/archive`, `/settings`, `/c/:code`.

Archived Repack aliases `/places`, `/archived`, and `/import-export` remain accepted. Print links accept `items=a,b` and `places=x,y`.

## Labels and scanner

All archived A4, Letter and thermal-roll stock dimensions, offsets, copies, code/deep-link payloads, text visibility, scaled preview and physical `@page` output are retained. QR SVGs use the workspace `qrcode` package and support arbitrary payloads.

Camera scanning uses native `BarcodeDetector` where available and the packaged `barcode-detector`/ZXing WASM fallback otherwise. The overlay also accepts typed and USB/Bluetooth keyboard-wedge input; outside the overlay, a wedge scan resolves through `/c/:code`. Camera access requires a secure browser context. No camera is requested until the scanner opens.

## Photos

Photo upload follows `unpack.photo.attach` → `kernel.file.upload_link` → `host.sendFile` → `kernel.file.finish`. Gallery/download links use `kernel.file.download_link` and `host.readFile`/`host.openFile`. Browser preparation validates JPEG/PNG/WebP, applies orientation, bounds dimensions and strips metadata where re-encoding is possible. Current core limits are 20 photos and 8 MB each. New-item photos are queued in memory and uploaded after item creation.

## Verification

```sh
pnpm --filter @twodb/unpack-ui check
pnpm --filter @twodb/unpack-ui test
```

Tests cover filter/ranking/tree cycles/stock arithmetic/print pagination/scan and wedge reducers/activity/QR reference parity/typed transport. The browser regression renders root and hub-style `MemoryRouter` routes, navigates to the editor, and verifies first-photo metadata → link → bytes → finish ordering. No inventory, files, object URLs or scan history is persisted; only view/scanner/print preferences use local storage.
