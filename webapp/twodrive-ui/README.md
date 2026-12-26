# TwoDrive web UI

Signed-in React website for TwoDB TwoDrive. It has no spaces and no offline data store. All production reads/actions use the typed `Host` in `src/host.ts`; only the unit tests provide a host implementation.

## Entry points

- `@twodb/twodrive-ui`: `TwoDrive`, `Host`, `Methods`, `Area`, `AREAS` and the browser contract DTOs.
- `webapp/twodrive`: `twodriveHost` website factory and `startWebsite({ spaces: false })`.

`src/api/twodrive.ts` is generated from the Rust contract. Browser-only ID and sorting aliases live in `domain.ts`, derived from those generated DTOs. The UI consumes `twodrive.batch.list` so recorded batches can be recovered after refresh; unfinished browser file handles must still be reselected. See [API.md](./API.md) for the signed-in and fixed public HTTP APIs.

Public-link tokens are intentionally not sent through workspace RPC. The standalone viewer exchanges the URL-fragment secret for a scoped HttpOnly cookie, then uses only fixed session/browse/preview/download/archive HTTP operations. It never loads workspace navigation, members, stars or mutation APIs.

## Transfer behavior

- Three concurrent transfers by default, from `twodrive.start`.
- Recursive drop/folder selection preserves relative paths; empty directories are included when exposed.
- Batch-scoped folder creation is cached and idempotent; unrelated folders are never merged.
- Per-file and aggregate progress, cancellation and retry. Refresh recovery is explicit and never claims byte-level resume.
- Replacement is a separate, twice-confirmed action and calls `upload.start` with the target and confirmation.
- No file bytes, tokens, ticket URLs, names or metadata are persisted in localStorage/IndexedDB. Only the grid/list preference is stored.

## Checks

```sh
pnpm --dir webapp/twodrive-ui check
pnpm --dir webapp/twodrive-ui test
pnpm --dir webapp/twodrive check
pnpm --dir webapp/twodrive build
```
