# AGENTS.md — Inkeep plugin

Inkeep is the plugin port of `apps/twopin` (kept for reference; do not add features there) — renamed
TwoPin → Inkeep. Pinterest-style pin boards (links + uploaded media with server-side metadata
fetching) plus a bookmark manager with two-way browser sync. The UI is the twopin webapp running as
a `ConsolePluginView`; the backend is Effect.

## Rules

- RPC methods: add/change the entry in `plugin.json` (`rpc`) and the Effect `Schema` input in
  `src/server/domain.ts` first, then the handler. Every handler takes `input: unknown`, decodes it and
  derives workspace/actor from `CurrentInvocation` (`src/server/scope.ts`) — never from the payload.
- Every query filters by `workspace_id` (boards/pins are workspace-scoped like the legacy app; the
  optional `space_id` on boards is validated against the actor's allowed Spaces on writes).
- `@effect/sql` specifics: fragments are built with `frag` from `src/server/domain/fragment.ts` and executed
  by the `PluginDatabase` client. `IN (…)` must use `inList(ids)` (an empty list must not emit `in ()`).
  Column/table identifiers in dynamic SQL use the `sql("name")` identifier form — never string concat.
- Fail with `HostError` codes from `src/server/errors.ts` (`badRequest`, `notFound`, `safe`). Do not leak
  SQL text, statement parameters, bootstrap data or credentials in messages.
- Binary assets (pin images/favicons/media, bookmark favicons) are NOT stored in Postgres: rows hold
  object-storage keys (`src/server/repository.ts` `assetKey`/`pinAssetKey`), bytes go through
  `PluginClient.storage`, and the declared `http.routes` in `plugin.json` (raw stream routes — no
  `rpc` target) are served by `src/server/http.ts`, which writes the bytes itself. The UI never
  hotlinks third-party origins — it loads `/apps/inkeep/pins/:id/{image,favicon,media}` and
  `/apps/inkeep/bookmarks/:id/favicon` (console-session authenticated).
- `src/server/lib/link-metadata.ts` is the fetcher (ported as-is): SSRF guards (http/https only,
  private/loopback IPs refused incl. v4-mapped v6, redirect hops re-validated), hard timeouts, byte
  caps, cheerio OG/Twitter extraction. Keep the guards — `link-metadata.test.ts` pins them.
- Bookmark sync (`src/server/sync.ts`): rows carry `rev` (DB trigger + `inkeep_sync_rev_seq`), the feed
  is `sync.changes { since }`, pushes are idempotent (client-generated ids; per-op SAVEPOINTs collect
  `{index, error}` instead of failing the batch). Deletes move rows under the per-workspace `Deleted`
  system folder (`system_kind = 'deleted'`), never hard-delete; purge/restore is explicit.
- Migrations: `Migrator.fromRecord`, table `inkeep_migrations` (no data migration from apps/twopin —
  that app is reference-only; this schema starts fresh at v1).
- UI: `src/ui` follows `blocks/CONVENTIONS.md` (one component per file, `partials/` presentational,
  `hooks/` logic; Blocks tokens + Tailwind utilities). Routing is the console's — the UI is state-based
  (`view` in `InkeepProvider`) and never uses react-router or its own fetch/auth. All data goes through
  `context.call` RPCs (`src/ui/lib/inkeep-client.ts`).
- Shared types are re-declared in `src/ui/lib/inkeep-client.ts` (plain TS, mirrors `src/server/domain.ts`);
  the UI imports them with a relative path.
- The Chrome MV3 sync extension (`apps/twopin/extension`) still exists for reference; its server base
  path would change from `/apps/twopin/api` to `/apps/inkeep` when revived.

## Verification

```sh
pnpm --filter @twodb/plugin-inkeep lint && pnpm --filter @twodb/plugin-inkeep build && pnpm --filter @twodb/plugin-inkeep test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/inkeep-plugin.test.ts   # real PostgreSQL
```

The integration test must stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role and
schema). Never install the real `inkeep` id from a test: provisioning rotates that role's password and
takes the live plugin down.

