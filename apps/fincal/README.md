# Fincal (legacy app — reference only)

> **Ported to `plugins/fincal`.** This app is kept for reference only and is no longer wired into the dev stack or
> workspace build; there is no data migration. Use `plugins/fincal` (Effect backend + console microfrontend).

Personal finance, **per space**. Every space is an isolated book (own accounts, budgets, investments, goals); every
member of the workspace sees every space and has full access (no per-space roles). Spaces come from the control-plane
registry (`/registry/spaces`), like TwoPlan.

- Backend: Fastify + Kysely, schema `fincal`, port 6419. Endpoints: `ENDPOINTS.md` (generated, `pnpm gen:docs`).
- Webapp: Vite on 6519 (`pnpm --filter @twodb/app-fincal-webapp dev`), proxies `/api` → gateway `/apps/fincal/api`.
- Dev: `pnpm --filter @twodb/app-twodb provision:dev fincal` → paste `FINCAL_PROVISION_TOKEN` into `.env`, run the gateway,
  then `pnpm --filter @twodb/app-fincal dev`.

## Features

- **Accounts**: bank, cash, UPI, wallet, credit cards (limit, utilisation, statement/due day, "pay bill" = transfer).
- **Transactions**: expense / income / transfer, categories, payee, payment method (UPI/card/cash/…), tags, notes, CSV export.
- **Budgets** (monthly per category) and **envelopes** (allocate, release, move, monthly fill; tag expenses to spend from one).
- **Goals** with target dates and required monthly saving.
- **Investments**: stocks, ETFs, mutual funds, gold/silver/platinum, FDs, RDs, bonds, PPF/EPF/NPS, crypto, real estate.
  FD/RD valued from terms (rate, compounding, dates); priced assets use quantity × manual price with buy/sell (weighted avg cost).
  **No live quotes** — prices/NAVs are entered by hand (bulk "Update prices").
- **Net worth** (live + daily snapshots, 12-month cash trend, target progress) incl. loans.
- **Retirement planner** (server-side projection, what-if, required saving).
- **Analytics**: monthly trend, category breakdown/trend, method/account split, payees, recurring, 3-month forecast.
- **Calculators** (client-side): EMI (+prepayment), SIP (+step-up), lumpsum, FD, RD, goal, SWP, FIRE, CAGR, inflation, card payoff, PPF.
- **Finance planning** (Calculators → first item): how much to save every month from today so the corpus funds retirement and still leaves
  a chosen amount. Inputs: current/retirement age, life expectancy, post-retirement monthly spend (today's money), already saved, inflation
  (default 6%), saving step-up % every N years, amount to leave behind, growth before/after retirement, and planned big expenses
  (name + today's-money amount + years from now, before or after retirement). Monthly model with inflation-linked withdrawals; the
  engine (`webapp/src/lib/plan.ts`) solves the starting monthly saving exactly (the plan is linear in it), so the end balance lands on
  the legacy target. Shows headline stats, corpus chart, saving schedule, year-by-year sheet (CSV), today's-money columns; inputs persist
  per space (`GET/PUT /finance-plan`). **Print** (toolbar) opens a 9-page A4 planner in the browser's print dialog → “Save as PDF”:
  summary page (KPIs, plain-English summary, corpus chart, assumptions), goals & money-flow page (corpus split donut, lifetime totals,
  goals table with inflated cost, yearly in/out bars), saving schedule with milestones, monthly tick-off trackers (4 step cards/page),
  year-by-year table and exact saving-year amounts. Print-only CSS; no PDF dependency.

Not included: live market data, bank/UPI import, recurring-transaction automation, multi-currency conversion, per-user permissions.
