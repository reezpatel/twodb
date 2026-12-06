# Repack

Personal inventory for makers (electronics, parts, cables, hardware, tools, craft, 3D printing, consumables) — migrated from `apps/twothing`.

- **Places** — nested tree (Room › Shelf › Drawer › Box …), cycle-safe moves, delete re-homes contents.
- **Items** — category spec templates, quantity/unit/low-stock, tags, photos, sourcing, stars; search across everything; bulk move.
- **Labels** — bulk-generated 6-char codes (`K7Q-M2X`, never reissued within 7 days or while in use), A4/Letter sheets and thermal rolls, QR deep links.
- **Scanning** — camera (native BarcodeDetector, ZXing-WASM fallback) and keyboard-wedge scanners: Find / Put away / +1 / −1.
- **Rest** — dashboard, activity log, CSV import/export, shortcuts (`S` scan, `N` new item, `/` or ⌘K search).

RPC surface: see `plugin.json` (`rpc`). Layout: `src/server` (Effect + `@effect/sql`), `src/ui` (React, hash routes).
