# Twodb Ecosystem

This repo is being rebuilt from a single monolith into an ecosystem of small,
independently deployable apps + shared core libraries. See the architecture
plan (canvas history / `docs/ECOSYSTEM_PLAN.md`) for full rationale. This file
is the quick orientation map.

## Layout

```
twodb/
├── archive/            ← frozen pre-ecosystem monolith (tag v0-monolith-archive)
├── core/                core-data, core-graph, core-async, core-platform, core-runtime
├── blocks/               shared design system + Storybook
├── apps/                 17 apps, each own schema/deploy, talk only through the Gateway (apps/twodb)
├── plugins/              process-isolated Effect plugins + console microfrontends (demo, dispatch, two-router, toolkit, twodoo, keypad, inkeep)
└── tools/                scaffolding / codegen scripts
```

## Status (what's real vs scaffolded right now)

All 36 workspace packages build clean (`pnpm install && npx turbo build`).
TwoDB has been boot-tested end to end (bootstraps SQLite, creates every
control-plane + better-auth table, listens, self-registers, serves
auth-guarded routes).

| Area                    | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blocks`                | carried forward from the old monolith (Radix/Tailwind/Storybook), convention docs added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `core/core-data`        | implemented: Postgres+Kysely runtime client, SQLite client, storage abstraction, config loader                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `core/core-graph`       | implemented: thin Memgraph (Neo4j bolt protocol) client wrapper, opt-in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `core/core-platform`    | implemented: manifest schema + Zod→endpoint.json + ENDPOINTS.md generator, auth (better-auth: passkey + Google + generic OIDC for PocketID + API keys + zero-setup migration), org/workspace/space model, Gateway-internal transport dialer, telemetry                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `core/core-async`       | implemented: Postgres-backed queue + LISTEN/NOTIFY broadcast, generic engine + Zod typed-schema-registry + MESSAGES.md generator                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `core/core-runtime`     | implemented: `twodb-cli` (loads any app's endpoint.json → live CLI), `shell` (tabs/panes runtime + pane-state contract, partials/hooks convention)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/twodb`            | **implemented** — control plane: zero-setup SQLite bootstrap (incl. better-auth tables), Docker orchestration (install/start/stop/restart/upgrade/remove app containers; static catalog with fixed ports; generic `deploy/docker/app.Dockerfile`), per-app registration tokens (no shared secret; hash-only storage; push + pull registration paths), Postgres schema+role provisioning, Gateway (HTTP routing + streaming proxy + federated search fan-out), admin webapp (passkey login, registry UI)                                                                                                                                                                                         |
| `apps/tworoute`         | implemented — LLM gateway: Space-scoped provider connections (openai-compatible + anthropic adapters), streaming `/completions`, workspace-API-key auth                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/twochat`          | **implemented** — Slack-style channels + DMs organized into dynamic, isolated list groups (workspace-wide or Space-scoped), per-conversation read-only/source properties with idempotent local imports, threads/reactions/pins/saved/drafts/read state, realtime WebSocket presence/events, attachment storage boundary (local now; TwoDrive S3 stub), notifications, and first-class bot/agent rich-block messages with durable interactive-button actions.                                                                                                                                                                                                                                    |
| `apps/twodrive`         | **implemented** — drive/file explorer: multiple S3/local backends, virtual storages (soft buckets w/ S3-compatible API, simplified access-key auth), central files table as source of truth, internal app-file API (`x-twodb-app` header, per-app folders in a default virtual storage + per-app overrides, `409 no_default_storage` without one), explorer UI + trash + share links                                                                                                                                                                                                                                                                                                            |
| `apps/twopin`           | **implemented (v1)** — Pinterest-style link boards: boards CRUD, pins with server-side metadata fetch (OG/Twitter/meta via cheerio; timeouts, byte caps, SSRF guard), image + favicon downloaded and stored in Postgres (served via `/pins/:id/image                                                                                                                                                                                                                                                                                                                                                                                                                                            | favicon`, never hotlinked), live add-pin preview endpoint, masonry-grid webapp |
| `plugins/toolkit`       | **implemented (plugin)** — central host for external MCP servers + API connectors, migrated from `apps/toolkit` to the Effect plugin system. Same UI (console microfrontend) + behaviour; Effect backend: Effect SQL (Postgres), host-encrypted connector secrets, cross-app calls via the console **bridge** (`bridge.invoke` → Dispatch runners), storage presigns via host capabilities, connector broadcasts on the **event bus** (`toolkit.connector.event`) + durable queues + SSE, poller as an Effect fiber with plugin-signed background invocations. Every installed plugin's **declared RPC surface** (not just HTTP-routed methods) is derived live into agent tools (`twodb.*`) behind per-space/agent allow-lists, invoked through the console bridge. |
| `apps/garden`           | **implemented** — knowledge base: AFFiNE-style notes (nested pages, TipTap block editor from `@twodb/editor`, properties, backlinks, peek view, ⌘K search, trash) + Notion-style databases as real Postgres tables (`database_record` polymorphic node table, `database_view`, one `db_<uuid>` table per database with uuid-named columns); table/kanban/list/gallery/calendar views, nested AND/OR filters, sorts, group-by, two-way relations, rollups and formulas compiled to SQL; space-scoped.                                                                                                                                                                                            |
| `plugins/twodoo`        | **implemented (plugin)** — tasks & habits, migrated from `apps/twodoo` to the Effect plugin system. Same UI (console microfrontend) + behaviour; Effect backend: Effect SQL (Postgres via the plugin Database), space-scoped boards/lists/tasks/checklist/tags/habits, TickTick-style quick-add + recurrence (spawning the next occurrence on completion), smart lists, habit streaks. |
| `plugins/inkeep`        | **implemented (plugin)** — Pinterest-style pin boards + bookmark manager with browser sync, migrated from `apps/twopin` (reference-only now) and renamed TwoPin → Inkeep. Same webapp UI as a console microfrontend; Effect backend: Effect SQL (Postgres via the plugin Database), server-side link metadata fetch (OG/Twitter via cheerio; timeouts, byte caps, SSRF guard — pinned by unit tests) with images/favicons/media stored in plugin **object storage** (served through declared raw HTTP routes, never hotlinked), tag chips/filters, bookmark folders with drag-drop nesting + soft-delete Deleted folder, idempotent two-way browser bookmark sync (rev feed via DB trigger + per-op savepointed batch push, restore/purge). Chrome sync extension stays in apps/twopin for reference. |
| remaining scaffold apps | **scaffolded only** (folder + generated docs pipeline + starter webapp skeleton where applicable) — not yet built out, per roadmap Phase 7+. Re-run `pnpm scaffold` any time; it never overwrites files that already exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Known gaps / deliberately deferred (see each app's README for detail)

- Docker orchestration is host-local (shells out to the `docker` CLI against
  a static in-repo catalog) — no multi-host fleet management, and the admin
  webapp doesn't expose the install/lifecycle buttons yet (API only).
- App releases come from a single repo-wide tag (`vX.Y.Z`); CI publishes
  `ghcr.io/<owner>/twodb-control` and the Demo, Dispatch, and Two Router
  packages on GitHub Packages (see `.github/workflows/release-app.yml`).
  Legacy per-app Docker images are no longer published. Nothing builds on
  `main`. The Compose example runs the control plane, Postgres, and RustFS;
  plugins install from exact package versions without a Docker socket.
  Old monolith release pipelines (twodb-server/runner images,
  desktop/android/ios builds, brew/choco publishes) are retired.

- TwoRoute's connection credentials are stored in plaintext — mirror
  TwoDB's `encryptSecret`/`decryptSecret` helper before real deployment.
- No usage/quota tracking, no OAuth-subscription-based LLM providers.
- Module Federation (true microfrontends) not yet implemented — the shell
  runtime and blocks exist, but no app has been split across build
  boundaries yet.

## Conventions every package/app must follow

1. **Docs-as-code**: every app ships `AGENTS.md`, `ENDPOINTS.md`, `MESSAGES.md` — the
   latter two are generated from Zod schemas (see `core-platform/manifest` and
   `core-async` registry), never hand-edited directly.
2. **UI components**: default home is the owning app. The moment a component is
   needed by a 2nd app (or is obviously generic), move it into `blocks`.
3. **Frontend structure**: one component per file; `partials/` = dumb/presentational
   only; `hooks/` = all business logic, with one "holding" hook per component that
   composes smaller business hooks. See `blocks/CONVENTIONS.md`.
4. **Transport**: apps never talk to each other directly — only through the Gateway
   (`apps/twodb`) over HTTP. No app links a transport library.
5. **Data**: one Postgres schema per app, provisioned by `apps/twodb`, accessed via
   `core-data/db` as a plain runtime client (no provisioning logic in the lib).
