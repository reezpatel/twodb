# AGENTS.md — TwoDrive plugin

TwoDrive is the plugin port of `apps/twodrive` (kept for reference only; do not add features there). The UI is
the twodrive webapp running as a `ConsolePluginView`; the backend is Effect.

## Rules

- RPC methods: add/change the entry in `plugin.json` (`rpc`) and the Effect `Schema` input in
  `src/server/domain.ts` first, then the handler in `src/server/handlers.ts`. Every handler takes
  `input: unknown`, decodes it and derives the workspace from `CurrentInvocation` (`src/server/scope.ts`) — never
  from the payload. TwoDrive is **workspace-scoped** (backends/storages belong to the workspace, not a Space).
- `entry` is the source of truth for the file tree (`src/server/store.ts`): never list a backend to answer a
  read, and route every write through the store so tracking stays consistent. Folder rows are tracked eagerly
  (ancestor chain); a trashed folder keeps every descendant row with its original path for restore.
- Paths are normalized with `normalizePath` (Effect — it fails with `invalid_path` on `.`/`..`/backslashes).
  Virtual-storage prefixes are applied by the store (`backendKey`), never by a driver.
- New S3 backends use Console-managed object storage (`PluginClient.storage`, capabilities `storage.read`,
  `storage.write`, `storage.delete`) under `backends/<backendId>/`; never ask for or persist Console credentials.
  Legacy external-S3 `secretAccessKey` values remain encrypted with the **host's** envelope encryption
  (`PluginClient.crypto`, capability `secrets.plugin`) bound to `backend:<id>`; see `src/server/secrets.ts` and
  `storage/registry.ts`. Never return `config.secretAccessKey`; `rowToBackend` strips it.
- Fail with `HostError` codes from `src/server/errors.ts` (`badRequest`, `fail`, `notFound`, `safe`). The console maps
  `*_not_found` → 404, `name_taken`/`in_use`/`no_default_storage` → 409, non-retryable → 400. Do not leak SQL,
  statement parameters, bucket credentials or ciphertext in messages.
- `@effect/sql`: rows come back snake_case; cast with `as unknown as Row[]`. Write jsonb as `${JSON.stringify(x)}::jsonb`.
- **Binary content**: the console's plugin RPC is JSON-only, so the UI sends/receives file bytes as base64
  (`entries.upload` / `entries.download`, capped at 32 MB). Anything bigger must use the HTTP surfaces.
- **HTTP routes** (`plugin.json` `http.routes`, handled in `src/server/http.ts`) go through the console's API-key
  gateway (`/apps/twodrive/...`, `Authorization: Bearer twodb_sk_…`) — never browser cookies. They are
  binary-safe raw handlers (`/s3/<storageId>/<key>`, `/app/objects/<path>`, `/shares/<token>`). Share links are
  therefore **machine links**, not public web links.
- UI: `src/ui` follows `blocks/CONVENTIONS.md` (one component per file, `partials/` presentational, `hooks/`
  logic; Blocks tokens + Tailwind utilities). Routing is the console's — the UI is state-based (`view` in
  `DriveProvider`) and never uses react-router or its own fetch/auth. All data goes through `context.call` RPCs
  (`src/ui/lib/drive-client.ts`). Image thumbnails fetch the file (≤ 2 MB) and render a data URL.

## Verification

```sh
pnpm --filter @twodb/plugin-twodrive lint && pnpm --filter @twodb/plugin-twodrive build && pnpm --filter @twodb/plugin-twodrive test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twodrive-plugin.test.ts   # real PostgreSQL + S3
```

The integration test must stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role and schema).
Never install the real `twodrive` id from a test: provisioning rotates that role's password and takes the live
plugin down.
