# AGENTS.md — Repack plugin

Repack (personal inventory for makers) is the plugin port of `apps/twothing` (kept for reference; do not add features there). The UI is the
old webapp running as a `ConsolePluginView`; the backend is Effect.

## Invariants

- Label codes are allocated ONLY through `generateCodes` / `resolveLabel` in `src/server/repository.ts` (advisory-locked; never reissued within
  `REISSUE_WINDOW_DAYS` or while on an item/place). Tests: `src/server/codes.test.ts` + the console integration test.
- Every user-typed/scanned code goes through `normalizeCode()` (`src/server/codes.ts`); non-matching input is a foreign manufacturer barcode.
- All stock/location changes write `activity` (`logActivity`).
- Data is workspace-scoped (`workspace_id` from `CurrentInvocation`, never the payload); there is no Space filter.
- RPC methods: add the entry in `plugin.json` (`rpc`) and the Effect `Schema` in `src/server/domain.ts` first, then the handler in
  `src/server/handlers.ts`. Fail with `HostError` codes from `src/server/errors.ts` (non-retryable codes surface as HTTP 400 in the console).
- Images are stored in Postgres (`image` table) and travel as base64 over RPC (`images.upload` / `images.get`); the UI shows them via
  `<StoredImage>`. CSV export/import are RPCs returning/accepting text.
- UI: `src/ui` keeps the original hash router (`/repack#/items/…`; QR deep links are `…/repack#/c/CODE`) and the `refreshAll()` convention —
  anything that changes data calls `refreshAll()`/`invalidate`. All data goes through `src/ui/lib/api.ts` → `context.call`; no fetch/auth.
- The camera scanner embeds the ZXing reader WASM (esbuild `binary` loader) — no network fetch for it.

## Verification

```sh
pnpm --filter @twodb/plugin-repack lint && pnpm --filter @twodb/plugin-repack build && pnpm --filter @twodb/plugin-repack test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/repack-plugin.test.ts   # real PostgreSQL
```

The integration test stages the plugin under a unique `it-<hex>` id. Never install the real `repack` id from a test (provisioning rotates the
role's password and takes the live plugin down).
