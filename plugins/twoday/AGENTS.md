# AGENTS.md — TwoDay plugin

TwoDay is the plugin port of `apps/twoday` (kept for reference; do not add features there). The UI is the
twoday webapp running as a `ConsolePluginView`; the backend is Effect.

## Rules

- RPC methods: add/change the entry in `plugin.json` (`rpc`) and the Effect `Schema` input in
  `src/server/domain.ts` first, then the handler. Every handler takes `input: unknown`, decodes it and
  derives workspace/Space from `CurrentInvocation` (`src/server/scope.ts`) — never from the payload.
- Every query filters by `workspace_id` + `space_id` (`src/server/repository.ts`). Caller-supplied Spaces on
  writes are validated against the actor's allowed set (`handlers.ts` `requireSpace`).
- `@effect/sql` specifics: fragments are built with `frag` from `src/server/domain/fragment.ts` and executed
  by the `PluginDatabase` client. `IN (…)` must use `inList(ids)` (an empty list must not emit `in ()`), and a
  list of conditions is joined with `frag.join(" and ", false)`.
- Fail with `HostError` codes from `src/server/errors.ts` (`badRequest`, `notFound`, `safe`). Do not leak SQL
  text, statement parameters, bootstrap data or credentials in messages.
- Event semantics (unchanged from the legacy app): timed events carry `startAt`/`endAt` instants, all-day
  events carry `startDate`/`endDate` days; both ends are exclusive. The `events.list` range is UTC date
  boundaries, at most 366 days.
- UI: `src/ui` follows `blocks/CONVENTIONS.md` (one component per file, `partials/` presentational,
  `hooks/` logic). Routing is the console's — the UI is state-based and never uses react-router or its own
  fetch/auth. All data goes through `context.call` RPCs (`src/ui/lib/twoday-client.ts`); Spaces come from the
  console's own `GET /api/spaces` (same origin).
- Shared types are re-declared in `src/ui/lib/twoday-client.ts` (plain TS, mirrors `src/server/domain.ts`);
  the UI imports them with a relative path.

## Verification

```sh
pnpm --filter @twodb/plugin-twoday lint && pnpm --filter @twodb/plugin-twoday build && pnpm --filter @twodb/plugin-twoday test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twoday-plugin.test.ts   # real PostgreSQL
```

The integration test must stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role and
schema). Never install the real `twoday` id from a test: provisioning rotates that role's password and
takes the live plugin down.
