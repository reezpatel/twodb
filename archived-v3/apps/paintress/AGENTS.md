> **Moved.** Paintress is now the **Layer** plugin (`plugins/layer`, route `/layer`): same boards UI, Effect-based backend. Kept for reference only; no data migration.

# AGENTS.md — Paintress

Miro-like boards (diagram canvas + markdown/mermaid docs) edited by a human
and LLM agents at once. **Implemented in Phase 1** — read `README.md` first.

## Invariants (don't break these)

- **Every item write goes through `store.applyBatch()`** — it is what makes
  undo (stored inverse ops), the event log and live WebSocket fan-out work.
  Never `update items` from a route.
- `src/shared/` is imported by the webapp: keep it free of node/DB imports.
- Positions are **relative to the parent item**; `pinned` means "a human placed
  this" and builders must not move it (unless `relayout`).
- New agent-facing endpoints: manifest entry first, then the route, then
  `pnpm gen:docs`. Run `pnpm test`, `scripts/smoke.ts` and `scripts/ui-check.mjs`.
- Storybook lives in `webapp/.storybook` (port **6528**, `pnpm storybook`):
  stories under `webapp/src/stories/` with `fixtures.tsx` (item factory,
  `WithDiagram` context, no-op commands). New presentational component → new
  story. `scripts/story-check.mjs` renders every story headlessly and fails on
  errors — run it after touching components.
- The diagram canvas is a **custom SVG engine** (`webapp/src/svg-canvas`) — no
  React Flow. One `<svg>`, world coords transformed by `useViewport`, pointer
  gestures as a state machine in `useInteractions`, shape paths from
  `src/shared/shapes.ts`. Node/edge look comes from `webapp/src/lib/canvas-theme.ts`
  (light + dark), never hardcoded hex in components.

## Before writing any route

- Add a `defineEndpoint(...)` to `src/manifest.ts` first (request/response
  Zod schemas + description) — this is the single source of truth
  `ENDPOINTS.md`/`endpoint.json` are generated from. Write the Fastify
  route to match it, not the other way around.
- This app only ever talks to other apps **through the Gateway**
  (the legacy Gateway) — never import `@twodb/core-platform/transport` or dial
  another app's URL directly.
- Identity arrives pre-resolved as `x-twodb-*` headers forwarded by the
  Gateway (see `apps/twochat/src/gateway-context.ts` for the read-side
  pattern) — never talk to better-auth or the org/workspace/space tables
  yourself.
- One Postgres schema, named `paintress`, provisioned by TwoDB
  (the control plane (`GET /registry/config`, via twodb-core)) — access it only via
  `@twodb/core-data/db`'s `createPgDb()`.
- On boot call `connectTwoDb({ manifest, httpUrl })` from `@twodb/twodb-core` (see
  `apps/twoday/src/index.ts`): it registers with the control plane, pings every 10s
  (30s of silence = inactive) and returns the app's Postgres/S3 config — never put
  `DATABASE_URL`/S3 settings in env. Use `twodb.gatewayFetch()` for calls to other
  apps; requests arriving via the gateway carry `x-gateway-verified`.

## Frontend (if this app has a webapp)

Follow `blocks/CONVENTIONS.md` exactly: one component per file,
`partials/` = dumb UI only, `hooks/` = all business logic with one holding
hook per component. Don't add anything to `blocks/` speculatively — only
once a second app needs the same component.

## Messaging

If this app needs background jobs or cross-app notifications, declare them
in `src/messages.ts` via `@twodb/core-async/registry`'s `defineJob`/
`defineBroadcastEvent` — don't reach for Redis/NATS (v1 is Postgres-backed
only, see the architecture decision log).
