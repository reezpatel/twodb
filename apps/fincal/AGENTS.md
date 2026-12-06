# AGENTS.md — Fincal

- Declare every endpoint with `route()` (src/lib/route.ts) in src/routes/*; the manifest derives from `allRoutes`. Run `pnpm gen:docs` after changes.
- Isolation: every table carries `workspace_id` + `space_id`. ALWAYS filter by both (use `scoped()` in lib/scope.ts); never query by bare id. All workspace members have full access to every space.
- Money is `numeric(16,2)`; pg returns strings → `toApi` converts known numeric columns to numbers.
- Valuation (FD/RD/stocks/…): lib/valuation.ts. Retirement math: lib/retirement.ts. Client-side calculators: webapp/src/lib/calc.ts.
- Finance planning (solved monthly saving, big expenses): webapp/src/lib/plan.ts — pure, test with `npx tsx scripts/plan-check.ts`; inputs persist via `/finance-plan` (routes/financePlan.ts, table `finance_plan`). Printable A4 planner: `routes/financeplan/print/` (PlanPrint + sections + static SVG charts + print.css); it is portalled into <body> only while printing — keep the on-screen page out of it, keep page height ≤ 271mm content.
- Webapp follows blocks/CONVENTIONS.md: holding hook per page (`use*Page.ts`), dumb partials.
