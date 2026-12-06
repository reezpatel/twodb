# Fincal plugin

Fincal is personal finance **per Space**, ported from the legacy `apps/fincal` (Fastify + Kysely) to the TwoDB
plugin system: a process-isolated, trusted first-party plugin with an **Effect backend** (`@twodb/plugin-sdk`,
`@effect/sql-pg`) and the original React/Blocks webapp as a Console microfrontend.

Every Space is an isolated book (own accounts, budgets, envelopes, goals, investments); every member of the
workspace sees every Space. There is **no data migration** from `apps/fincal` — it stays in the repository for
reference only, and the plugin starts from a clean `plugin_fincal` schema.

## Features

- **Accounts**: bank, cash, UPI, wallet, credit cards (limit, utilisation, statement/due day, "pay bill" = transfer).
- **Transactions**: expense / income / transfer, categories, payee, payment method, tags, notes, CSV export.
- **Budgets** (monthly per category) and **envelopes** (allocate, release, move, monthly fill).
- **Goals** with target dates and required monthly saving.
- **Investments**: stocks, ETFs, mutual funds, metals, FDs, RDs, bonds, PPF/EPF/NPS, crypto, real estate.
  FD/RD are valued from their terms; priced assets use quantity × manual price with buy/sell (weighted-average cost).
  **No live quotes** — prices/NAVs are entered by hand (bulk "Update prices").
- **Net worth** (live + daily snapshots, 12-month cash trend, target progress) including loans.
- **Retirement planner** (server-side projection, what-if, required saving) and a **finance plan**
  (solved monthly saving, big expenses) with a printable A4 planner.

## Layout

```
src/server/main.ts        boot: bootstrap → migrations → runPlugin
src/server/migrations.ts  schema (one Effect Migrator step; identical to the legacy DDL)
src/server/scope.ts       workspace + Space derived from the verified invocation
src/server/errors.ts      HostError mapping (typed failures; `safe` wrapper)
src/server/schemas.ts     request schemas (effect Schema) — the legacy zod shapes
src/server/repository.ts  every query/write, filtered by workspace_id + space_id
src/server/handlers.ts    the RPC surface (one handler per legacy route)
src/server/finance.ts     accounts with balances, holdings, net worth, seeding
src/server/valuation.ts   pure holding valuation (FD/RD/priced/manual)
src/server/retirement.ts  pure retirement projection
src/ui/                   the webapp as a ConsolePluginView (host routing, RPC client)
plugin.json               RPC surface + HTTP routes; UI at /fincal
```

## Backend: what changed vs apps/fincal

- **Effect SQL** (`@effect/sql-pg`) instead of Kysely; `Migrator.fromRecord` instead of an idempotent `applySchema`.
  Tables, columns and constraints are identical.
- **Identity**: `x-twodb-*` forwarded headers → the verified `CurrentInvocation` the console signs. The handler
  derives `(workspaceId, allowed Spaces)` from it; the request's `spaceId` must be one of them (`space_forbidden`).
- **Routes → RPC**: every legacy REST route is one RPC method (`GET /accounts` → `accounts.list`,
  `PATCH /transactions/:id` → `transactions.update` with `id` in the payload). The same methods are declared in
  `plugin.json` `http.routes`, so API-key clients keep a REST surface at `/apps/fincal/<path>`.
- **Validation**: zod → effect `Schema`; `Money` still accepts numbers or numeric strings.
- **Errors**: `{ error: code }` → typed `HostError`s. `<table>_not_found` → 404, `invalid_input` → 400,
  `in_use`/`conflict` → 409 (mapped by the console); anything else is `fincal_failed` (retryable, 502).
- **Domain math** (`valuation.ts`, `retirement.ts`, `rows.ts`, dates) is a verbatim port; a parity test checks the
  valuation and retirement output is identical to `apps/fincal`.

## UI: what changed vs apps/fincal/webapp

The pages, hooks, dialogs, charts and the print document are unchanged. Only the integration points moved:

- `lib/api.ts` keeps the `get/post/patch/put/del` surface and translates each legacy call to one RPC through
  `context.call` — no `fetch`, no cookies, no `/api` proxy.
- `lib/host-router.tsx` is a small react-router-compatible shim (`useParams`, `useNavigate`, `useSearchParams`,
  `<Link>`) over the console's URL: the console owns routing, `host.navigate` pushes the real path.
- `lib/host.tsx` reads/creates Spaces through the console's `/api/spaces` (Spaces are a console entity).
- `Shell` no longer renders sign-out/theme (the console does); the Blocks nav sidebar and the Space picker stay.
- Routes are the same (`/` and `/s/:spaceId/<section>`, `calculators` → `calculators/finance-planning`).

## Build / test

```sh
pnpm --filter @twodb/plugin-fincal lint && pnpm --filter @twodb/plugin-fincal build && pnpm --filter @twodb/plugin-fincal test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/fincal-plugin.test.ts   # real PostgreSQL + S3
TWODB_BROWSER_TEST=true CHROMIUM_PATH=… pnpm --filter @twodb/twodb-console exec tsx --test test/fincal-browser.test.ts
```

The integration/browser tests stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role and
schema). Never install the real `fincal` id from a test: provisioning rotates that role's password and takes the
live plugin down. `pnpm run local:v3-stack` preinstalls fincal.

Not included: live market data, bank/UPI import, recurring-transaction automation, multi-currency conversion,
per-user permissions.
