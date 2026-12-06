# AGENTS.md — TwoDoo plugin

TwoDoo is the plugin port of `apps/twodoo` (kept for reference; do not add features there). The UI is the
twodoo webapp running as a `ConsolePluginView`; the backend is Effect.

## Rules

- RPC methods: add/change the entry in `plugin.json` (`rpc`) and the Effect `Schema` input in
  `src/server/domain.ts` first, then the handler. Every handler takes `input: unknown`, decodes it and
  derives workspace/Space/actor from `CurrentInvocation` (`src/server/scope.ts`) — never from the payload.
- Every query filters by `workspace_id` + `space_id` (`src/server/repository.ts`). Caller-supplied Spaces on
  writes are validated against the actor's allowed set (`handlers.ts` `requireSpace`).
- `@effect/sql` specifics: fragments are built with `frag` from `src/server/domain/fragment.ts` and executed
  by the `PluginDatabase` client. `IN (…)` must use `inList(ids)` (an empty list must not emit `in ()`), and
  a list of conditions is joined with `frag.join(" and ", false)`.
- Fail with `HostError` codes from `src/server/errors.ts` (`badRequest`, `notFound`, `safe`). Do not leak SQL
  text, statement parameters, bootstrap data or credentials in messages.
- The `task`/`board`/`list`/`habit` rows carry an intrinsic `space_id`; a Space is never moved between Spaces.
- UI: `src/ui` follows `blocks/CONVENTIONS.md` (one component per file, `partials/` presentational,
  `hooks/` logic; Blocks tokens + Tailwind utilities). Routing is the console's — the UI is state-based
  (`view` in `TwoDooProvider`) and never uses react-router or its own fetch/auth. All data goes through
  `context.call` RPCs (`src/ui/lib/twoodoo-client.ts`).
- Shared types are re-declared in `src/ui/lib/twoodoo-client.ts` (plain TS, mirrors `src/server/domain.ts`);
  the UI imports them with a relative path.
- Do not edit `editor/` for plugin needs; compose `RichTextEditor` through its props.

## Verification

```sh
pnpm --filter @twodb/plugin-twodoo lint && pnpm --filter @twodb/plugin-twodoo build && pnpm --filter @twodb/plugin-twodoo test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twoodoo-plugin.test.ts   # real PostgreSQL
```

The integration test must stage the plugin under a unique `it-<hex>` id (distinct PostgreSQL role and
schema). Never install the real `twodoo` id from a test: provisioning rotates that role's password and
takes the live plugin down.

