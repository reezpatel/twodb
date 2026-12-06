# AGENTS.md — Fincal (plugin)

- Effect plugin (`plugins/fincal`), ported from `apps/fincal` (reference-only; no data migration). Backend in
  `src/server`, UI in `src/ui`, contract in `plugin.json`. Verify with the commands in README.md.
- **Every RPC names a Space** (`spaceId` in the payload) or a record id whose Space is resolved inside the
  workspace first. Never query by bare id without `workspace_id`; every table carries `workspace_id` + `space_id`.
  Access is workspace-level: any Space the invocation allows (`scope.ts`).
- Add a method: schema in `schemas.ts` (effect `Schema`; `Money` for numbers-or-strings) → query in
  `repository.ts` → handler in `handlers.ts` (use `handleInSpace` / `handle`) → `plugin.json` `rpc` **and** the
  matching `http.routes` entry → `src/ui/lib/api.ts` route table if the UI calls it.
- PATCH inputs use `partialInput(Shape)` (`Schema.partial`); do not hand-roll `Schema.optional(field)` — on an
  already-refined field it produces a broken parser at runtime.
- Money is `numeric(16,2)`; `@effect/sql-pg` returns strings → `toApi` (`rows.ts`) converts the known numeric
  columns to numbers at the API edge. `date` columns come back as JS Dates → use `isoDay`, never `String(date)`.
- Valuation (`valuation.ts`), retirement (`retirement.ts`) and the planner inputs are pure; keep them identical to
  the legacy modules (`domain.test.ts` + the parity check). Client-side calculators: `src/ui/lib/calc.ts`;
  finance planning: `src/ui/lib/plan.ts` (`npx tsx scripts/plan-check.ts` in the legacy app).
- UI: the pages are the legacy webapp, unchanged. New navigation must go through `lib/host-router` (never
  `react-router`, never `window.history`), and data through `lib/api.ts` (never `fetch`). `Link` hrefs are built
  from the host's `basePath` — do not hardcode `/fincal`.
- The A4 planner (`routes/financeplan/print/`) is portalled into `<body>` only while printing; keep the on-screen
  page out of it and page height ≤ 271mm content.
- Tests stage the plugin under a unique `it-<hex>` id; never install the real `fincal` id from a test.
