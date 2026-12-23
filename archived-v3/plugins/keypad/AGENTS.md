# AGENTS.md — Keypad plugin

Read `README.md` first. Keypad is the plugin port of `apps/garden` (kept for reference; do not add
features there). The UI is the Garden webapp running as a `ConsolePluginView`; the backend is Effect.

## Rules

- RPC methods: add/change the entry in `plugin.json` (`rpc`) and the Effect `Schema` in
  `src/server/handlers.ts` first, then the handler. Every handler takes `input: unknown`, decodes it and
  derives workspace/Space/actor from `CurrentInvocation` (`src/server/scope.ts`) — never from the payload.
- Every query filters by `workspace_id` + the allowed Spaces (`spaceScope` / `spaceScopeAs` in
  `repository.ts`; `Scope.allSpaces` skips the Space predicate). A record's Space is intrinsic: take it
  from the record (`rec.space_id`), never from "the first selected Space"; root creates take it from the
  request (`spaceId`, validated with `allowsSpace` + `validateSpaces`). Never write the legacy `"default"`
  sentinel (`DEFAULT_SPACE`) for a new record.
- Space is a top-level entity in the UI: the sidebar renders one section per Space (`useSidebar` →
  `sections`, `Sidebar.tsx`) whose title is the Space name and the link to everything in it; one Trash
  (`/trash`, footer) spans every Space in scope. Space-scoped pages use `spacePath(spaceId, "all" | "trash")`,
  and drag-and-drop / pickers never offer another Space's records.
- Dynamic SQL identifiers (`db_<uuid>` tables, `"<field uuid>"` columns) are only ever built through
  `src/server/domain/dynamic-table.ts` (`tableRef`, `columnRef`), which validate uuids. Formula literals
  become bind parameters. Never interpolate user strings into SQL.
- `@effect/sql` specifics: fragments are built with `frag` from `domain/fragment.ts` and executed by the
  client passed in (`client\`…\``), inside `sql.withTransaction`when several statements must be atomic.
Use`frag.join(lit, false)`for lists that must not be parenthesised, and`inList(ids, "uuid")`for`IN (…)`(an empty list must not emit`in ()`). Data-modifying CTEs need `returning`.
- Fail with `HostError` codes from `src/server/errors.ts` (`badRequest`, `notFound`, `safe`). Do not leak
  SQL text, statement parameters, bootstrap data or credentials in messages.
- New field types need: `src/shared/model.ts` (types, labels, operators), `SQL_TYPES` (if physical),
  `coerceValue` + `convertValues`, `fieldExpr`, filter semantics in `domain/filters.ts`, and UI in
  `src/ui/database/fields/` (display, editor, icon).
- Keep the invariant: a page's `database_id` is its parent database, else the Space's default Notes database.
- UI: `src/ui` follows `blocks/CONVENTIONS.md` (one component per file, `partials/` presentational,
  `hooks/` logic; Blocks tokens + Tailwind utilities). Routing is the host's — use `useNavigate()` /
  `useHostRoute()` from `src/ui/lib/host-router.tsx`, never react-router. Assets are `asset:<id>` refs
  resolved by `src/ui/lib/assets.tsx`; do not store presigned URLs in content.
- Shared types live in `src/shared/model.ts` and are imported by the UI with a relative path (no `@shared`).
- Do not edit `editor/` for plugin needs; compose `BlockEditor` through its props.

## Verification

```sh
pnpm --filter @twodb/plugin-keypad lint && pnpm --filter @twodb/plugin-keypad build && pnpm --filter @twodb/plugin-keypad test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/keypad-plugin.test.ts   # real PostgreSQL + S3
TWODB_BROWSER_TEST=true CHROMIUM_PATH=… pnpm --filter @twodb/twodb-console exec tsx --test test/keypad-browser.test.ts
```

The integration/browser tests must stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role
and schema). Never install the real `keypad` id from a test: provisioning rotates that role's password and
takes the live plugin down.
