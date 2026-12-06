# Two Draw plugin

Two Draw is the TwoDB Console port of **Garden**: a knowledge base with AFFiNE-style notes (TipTap docs,
properties, backlinks, peek view) and Notion-style databases (a real Postgres table per database, saved
views, filters, sorts, rollups and SQL-compiled formulas). It runs as a process-isolated, trusted
first-party plugin: an Effect-based worker (`@twodb/plugin-sdk`) plus a React/Blocks microfrontend.

There is **no data migration** from the legacy `apps/garden` (Fastify + Kysely). The app lives on in the
repository for reference only; Two Draw starts from a clean `plugin_two_draw` schema.

## Layout

```
src/shared/model.ts      contract shared by server and UI (field/view/record types, pure helpers)
src/server/main.ts       boot: bootstrap → migrations → runPlugin
src/server/migrations.ts schema (database_record, database_view, record_link, asset metadata)
src/server/scope.ts      workspace + Space + actor derived from CurrentInvocation
src/server/errors.ts     HostError mapping (typed failures; safe wrapper)
src/server/repository.ts records, tree, catalog (one recursive CTE), rows/query, values, relations
src/server/schema-store.ts fields + views CRUD (type changes convert values; formulas follow renames)
src/server/trash.ts      soft delete subtree, restore, permanent delete, search, backlinks
src/server/domain/       dynamic tables (db_<uuid>), field → SQL, filters, formula compiler, values
src/ui/                  the Garden webapp as a ConsolePluginView (host-owned routing + Space)
plugin.json              RPC surface + permissions (storage.*); UI at /two-draw
```

## Behaviour kept from Garden

- **Every page lives in a database.** `page.database_id` is its parent if that is a database, else the
  Space's default **Notes** database (created lazily, one per Space).
- A database owns a real Postgres table `db_<uuid>` with one column per field, **named by the field uuid**;
  identifiers are only ever built from validated uuids (`domain/dynamic-table.ts`), values are parameters.
- Field type changes go add-temp-column → convert in JS → drop → rename, so every type pair works.
- Every field — physical, system (`title`, `created_time`, `updated_time`, `created_by`), relation,
  rollup and formula — compiles to one SQL expression, so filters and sorts work uniformly.
- Two-way relations keep the reverse column in sync; trashing takes the whole subtree; restoring
  re-parents to the root when the parent is gone; permanent delete drops nested databases' tables.
- Scope = `workspace_id` + `space_id` on every query. The active Space is **the console's** (the host
  passes it in the invocation) — Garden's in-app Space switcher is gone.

## What changed for the plugin model

- **Routing**: the console owns history and the `/two-draw` base route; the UI maps `context.routePath`
  (`/all`, `/trash`, `/<id>`) and reads `?peek=` / `?view=` from the URL. No react-router.
- **Images and covers** live in object storage, not `bytea`: `assets.create` registers metadata and returns
  a presigned PUT URL; the browser uploads straight to storage. Content stores a durable `asset:<id>`
  reference and `<AssetImage>` resolves it to a short-lived presigned GET URL.
- **Person fields** hold free-text names (no gateway member directory in the plugin).
- **Federated search** is `search.federated` (results carry `/two-draw/<id>` links), for the console's
  cross-plugin search.

## Effect-specific optimisations (vs the Fastify/Kysely original)

- `loadCatalog` (fields of a database and every database reachable through relations, 3 hops) is **one
  recursive CTE** instead of a breadth-first loop that awaited a query per frontier database.
- Independent reads run concurrently with `Effect.all` (ancestors + property values on page open; rows +
  total count on query; catalog + views on database open).
- Writes that span `database_record` and a dynamic table run in **one `withTransaction`** (create page,
  create database, retype field, trash, permanent delete).
- Dynamic-table helpers are fragments composed outside any Effect and executed by the (transaction) client.
  `frag.join(lit, false)` is required for `ORDER BY`/column lists — `@effect/sql`'s `join` adds parentheses
  by default, which turns a list into a row constructor.
- Typed failures: every handler maps to a stable `HostError.code` (`invalid_input`, `not_found`,
  `record_not_found`, `view_mismatch`, …). The console maps codes to HTTP statuses.

## Build and test

```sh
pnpm --filter @twodb/plugin-protocol build
pnpm --filter @twodb/plugin-sdk build
pnpm --filter @twodb/plugin-two-draw build      # dist/server.js + dist/ui.js + dist/ui.css
pnpm --filter @twodb/plugin-two-draw lint
pnpm --filter @twodb/plugin-two-draw test        # unit: formula compiler, filters, content, host router, api client
```

Real-runtime checks (PostgreSQL + S3 running, packages built):

```sh
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/two-draw-plugin.test.ts
TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium pnpm --filter @twodb/twodb-console exec tsx --test test/two-draw-browser.test.ts
```

The integration test stages the built artifact under a unique plugin id (`it-<hex>`): never install the real
`two-draw` id in tests, provisioning rotates that role's PostgreSQL password and locks a live console out.

`pnpm run local:v3-stack` preinstalls Two Draw alongside Dispatch and Two Router.

If a live worker dies with `28P01 password authentication failed for user "plugin_two_draw"`, its stored
credentials were rotated behind the console's back. Repair with
`pnpm --filter @twodb/twodb-console exec tsx scripts/repair-plugin-db.ts <workDir> two-draw` and restart.
