import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginDatabase } from "@twodb/plugin-sdk/server";
import type { SqlClient } from "@effect/sql/SqlClient";
import * as S from "./schemas.js";
import { badRequest, decode, safe } from "./errors.js";
import { requireSpace, scopeOf, type Scope } from "./scope.js";
import * as repo from "./repository.js";
import * as fin from "./finance.js";
import { projectRetirement, type RetirementInput } from "./retirement.js";
import { addMonths, currentMonth, daysInMonth, isoDay, monthRange, today } from "./dates.js";
import { num, round2, toApi, toApiList, type Row } from "./rows.js";

// ---------------------------------------------------------------------------
// Handlers. `safe` maps unknown failures to `fincal_failed`; typed HostErrors keep their code.
// Every handler decodes its input, derives the (workspace, Spaces) scope from the verified
// invocation, and insists the named Space is one the actor may act in.
// ---------------------------------------------------------------------------

type Db = SqlClient;
type Ctx = { sql: Db; scope: Scope };
const ctx: Effect.Effect<Ctx, HostError, Db | CurrentInvocation> = Effect.all({ sql: PluginDatabase, scope: Effect.map(CurrentInvocation, scopeOf) });

type AnyEffect<A> = Effect.Effect<A, any, any>;

/** Decode `schema`, then run `fn` with the database + the actor's scope. */
const handle = <A, I, R>(schema: Schema.Schema<A, I>, input: unknown, fn: (c: Ctx, body: A) => AnyEffect<R>): AnyEffect<R> =>
  safe(Effect.flatMap(decode(schema, input ?? {}), (body) => Effect.flatMap(ctx, (c) => fn(c, body)) as Effect.Effect<R, HostError, any>));

/** Like `handle`, but the request names a Space that must be allowed for the actor. */
const handleInSpace = <A extends { spaceId?: string }, I, R>(
  schema: Schema.Schema<A, I>,
  input: unknown,
  fn: (c: Ctx, spaceId: string, body: A) => AnyEffect<R>,
): AnyEffect<R> =>
  safe(
    Effect.flatMap(decode(schema, input ?? {}), (body) =>
      Effect.flatMap(ctx, (c) => Effect.flatMap(requireSpace(c.scope, body.spaceId), (spaceId) => fn(c, spaceId, body) as Effect.Effect<R, HostError, any>)),
    ),
  );

const ok = { ok: true as const };

export const handlers = {
  // ── dashboard & analytics ────────────────────────────────────────────────────────────────────────────────

  "overview.get": (input: unknown) =>
    handleInSpace(S.MonthInput, input, ({ sql, scope }, sid, { month: m }) =>
      Effect.gen(function* () {
        yield* fin.ensureSeeded(sql, scope, sid);
        const mo = m ?? currentMonth();
        const [from, to] = monthRange(mo);
        const prev = monthRange(addMonths(mo, -1));
        const W = sql`workspace_id = ${scope.workspaceId} and space_id = ${sid}`;
        const tot = yield* sql<Row>`
          select
            coalesce(sum(amount) filter (where kind = 'income' and date >= ${from} and date < ${to}), 0) as income,
            coalesce(sum(amount) filter (where kind = 'expense' and date >= ${from} and date < ${to}), 0) as expense,
            coalesce(sum(amount) filter (where kind = 'income' and date >= ${prev[0]} and date < ${prev[1]}), 0) as p_income,
            coalesce(sum(amount) filter (where kind = 'expense' and date >= ${prev[0]} and date < ${prev[1]}), 0) as p_expense
          from txn where ${W}`;
        const topCats = yield* sql<Row>`
          select c.id, coalesce(c.name, 'Uncategorized') as name, coalesce(c.color, '#9ca3af') as color, sum(t.amount) as amount
          from txn t left join category c on c.id = t.category_id
          where t.workspace_id = ${scope.workspaceId} and t.space_id = ${sid} and t.kind = 'expense' and t.date >= ${from} and t.date < ${to}
          group by c.id, c.name, c.color order by amount desc limit 6`;
        const bud = yield* sql<Row>`
          select coalesce(sum(b.amount), 0) as budget,
            coalesce(sum((select coalesce(sum(t.amount), 0) from txn t where t.category_id = b.category_id and t.kind = 'expense' and t.date >= ${from} and t.date < ${to})), 0) as spent,
            count(*) as n
          from budget b where b.workspace_id = ${scope.workspaceId} and b.space_id = ${sid}`;
        const recent = yield* sql<Row>`
          select t.*, a.name as account_name, c.name as category_name, c.color as category_color
          from txn t left join account a on a.id = t.account_id left join category c on c.id = t.category_id
          where t.workspace_id = ${scope.workspaceId} and t.space_id = ${sid}
          order by t.date desc, t.created_at desc limit 8`;

        const nw = yield* fin.currentNetWorth(sql, scope, sid);
        yield* fin.upsertSnapshot(sql, scope, sid, nw.summary);

        const income = num(tot[0].income);
        const expense = num(tot[0].expense);
        const isCurrent = mo === currentMonth();
        const dayOfMonth = isCurrent ? Number(today().slice(8, 10)) : daysInMonth(mo);
        const projectedExpense = isCurrent ? round2((expense / Math.max(1, dayOfMonth)) * daysInMonth(mo)) : expense;
        const cards = nw.accounts
          .filter((a) => a.type === "credit_card")
          .map((a) => ({
            id: a.id,
            name: a.name,
            due: a.due,
            limit: a.creditLimit,
            utilizationPct: a.utilizationPct,
            dueDay: a.dueDay,
            statementDay: a.statementDay,
          }));
        const budget = num(bud[0].budget);
        const budSpent = num(bud[0].spent);
        return {
          month: mo,
          income: round2(income),
          expense: round2(expense),
          net: round2(income - expense),
          savingsRate: income > 0 ? round2(((income - expense) / income) * 100) : null,
          previous: { income: num(tot[0].p_income), expense: num(tot[0].p_expense) },
          projectedExpense,
          dayOfMonth,
          daysInMonth: daysInMonth(mo),
          budget: { amount: round2(budget), spent: round2(budSpent), count: Number(bud[0].n), pct: budget > 0 ? round2((budSpent / budget) * 100) : null },
          netWorth: nw.summary,
          accounts: nw.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, color: a.color })),
          cards,
          topCategories: topCats.map((c) => ({
            id: c.id,
            name: c.name,
            color: c.color,
            amount: num(c.amount),
            pct: expense > 0 ? round2((num(c.amount) / expense) * 100) : 0,
          })),
          recent: toApiList([...recent]),
        };
      }),
    ),

  "analytics.get": (input: unknown) =>
    handleInSpace(S.AnalyticsInput, input, ({ sql, scope }, sid, { from: f, to: t }) =>
      Effect.gen(function* () {
        const to = t ?? today();
        const from = f ?? `${addMonths(to.slice(0, 7), -11)}-01`;
        const W = sql`t.workspace_id = ${scope.workspaceId} and t.space_id = ${sid} and t.date >= ${from} and t.date <= ${to}`;

        const monthlyRows = yield* sql<Row>`
          select to_char(t.date, 'YYYY-MM') as m,
            coalesce(sum(t.amount) filter (where t.kind = 'income'), 0) as income, coalesce(sum(t.amount) filter (where t.kind = 'expense'), 0) as expense
          from txn t where ${W} group by 1`;
        const byMonth = new Map(monthlyRows.map((r) => [r.m, r]));
        const months: string[] = [];
        for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1)) months.push(m);
        const monthly = months.map((m) => {
          const r = byMonth.get(m);
          const income = num(r?.income);
          const expense = num(r?.expense);
          return {
            month: m,
            income: round2(income),
            expense: round2(expense),
            net: round2(income - expense),
            savingsRate: income > 0 ? round2(((income - expense) / income) * 100) : null,
          };
        });

        const cat = (kind: string) =>
          sql<Row>`
            select c.id, coalesce(c.name, 'Uncategorized') as name, coalesce(c.color, '#9ca3af') as color, sum(t.amount) as amount, count(*) as n
            from txn t left join category c on c.id = t.category_id where ${W} and t.kind = ${kind} group by c.id, c.name, c.color order by amount desc`;
        const [expCats, incCats] = yield* Effect.all([cat("expense"), cat("income")]);
        const totalExpense = monthly.reduce((s, x) => s + x.expense, 0);
        const totalIncome = monthly.reduce((s, x) => s + x.income, 0);
        const withPct = (xs: readonly Row[], total: number) =>
          xs.map((c) => ({
            id: c.id,
            name: c.name,
            color: c.color,
            amount: num(c.amount),
            count: Number(c.n),
            pct: total > 0 ? round2((num(c.amount) / total) * 100) : 0,
          }));

        const categoryTrend = yield* sql<Row>`
          select c.id, c.name, to_char(t.date, 'YYYY-MM') as month, sum(t.amount) as amount
          from txn t join category c on c.id = t.category_id
          where ${W} and t.kind = 'expense' group by c.id, c.name, month order by month`;
        const byMethod = yield* sql<Row>`
          select coalesce(t.method, 'other') as k, sum(t.amount) as amount from txn t where ${W} and t.kind = 'expense' group by 1 order by amount desc`;
        const byAccount = yield* sql<Row>`
          select a.name as k, a.type, a.color, sum(t.amount) as amount
          from txn t join account a on a.id = t.account_id where ${W} and t.kind = 'expense' group by a.id, a.name, a.type, a.color order by amount desc`;
        const payees = yield* sql<Row>`
          select t.payee as k, sum(t.amount) as amount, count(*) as n from txn t
          where ${W} and t.kind = 'expense' and t.payee is not null group by t.payee order by amount desc limit 10`;
        const weekday = yield* sql<Row>`
          select extract(dow from t.date)::int as d, sum(t.amount) as amount, count(*) as n
          from txn t where ${W} and t.kind = 'expense' group by 1 order by 1`;
        const recurring = yield* sql<Row>`
          select t.payee, count(distinct to_char(t.date, 'YYYY-MM')) as months, avg(t.amount) as avg_amount, max(t.date)::date as last_date
          from txn t where ${W} and t.kind = 'expense' and t.payee is not null group by t.payee having count(distinct to_char(t.date, 'YYYY-MM')) >= 3 order by months desc, avg_amount desc limit 10`;
        const biggest = yield* sql<Row>`
          select t.amount, t.date, t.payee, c.name as category from txn t left join category c on c.id = t.category_id
          where ${W} and t.kind = 'expense' order by t.amount desc limit 5`;

        // Forecast: linear trend over up to the last 6 completed months.
        const cur = currentMonth();
        const done = monthly.filter((x) => x.month < cur).slice(-6);
        const forecast: { month: string; income: number; expense: number; net: number }[] = [];
        if (done.length >= 2) {
          const fe = trend(done.map((x) => x.expense));
          const fi = trend(done.map((x) => x.income));
          const startMonth = done[done.length - 1].month;
          for (let k = 1; k <= 3; k++) {
            const e = round2(fe(done.length - 1 + k));
            const i = round2(fi(done.length - 1 + k));
            forecast.push({ month: addMonths(startMonth, k), income: i, expense: e, net: round2(i - e) });
          }
        }
        const n = Math.max(1, monthly.length);
        const daySpan = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
        return {
          from,
          to,
          monthly,
          stats: {
            totalIncome: round2(totalIncome),
            totalExpense: round2(totalExpense),
            net: round2(totalIncome - totalExpense),
            avgMonthlyIncome: round2(totalIncome / n),
            avgMonthlyExpense: round2(totalExpense / n),
            savingsRate: totalIncome > 0 ? round2(((totalIncome - totalExpense) / totalIncome) * 100) : null,
            avgDailyExpense: round2(totalExpense / Math.max(1, daySpan)),
          },
          expenseByCategory: withPct(expCats, totalExpense),
          incomeByCategory: withPct(incCats, totalIncome),
          categoryTrend: categoryTrend.map((r) => ({ id: r.id, name: r.name, month: r.month, amount: num(r.amount) })),
          byMethod: byMethod.map((r) => ({ method: r.k, amount: num(r.amount) })),
          byAccount: byAccount.map((r) => ({ name: r.k, type: r.type, color: r.color, amount: num(r.amount) })),
          topPayees: payees.map((r) => ({ payee: r.k, amount: num(r.amount), count: Number(r.n) })),
          byWeekday: Array.from({ length: 7 }, (_, d) => ({
            day: d,
            amount: num(weekday.find((r) => Number(r.d) === d)?.amount),
            count: Number(weekday.find((r) => Number(r.d) === d)?.n ?? 0),
          })),
          recurring: recurring.map((r) => ({
            payee: r.payee,
            months: Number(r.months),
            avgAmount: round2(num(r.avg_amount)),
            lastDate: isoDay(r.last_date as Date),
          })),
          biggest: biggest.map((r) => ({
            amount: num(r.amount),
            date: r.date instanceof Date ? isoDay(r.date) : r.date,
            payee: r.payee,
            category: r.category,
          })),
          forecast,
        };
      }),
    ),

  // ── accounts ────────────────────────────────────────────────────────────────────────────────────────────

  "accounts.list": (input: unknown) =>
    handleInSpace(S.ListAccountsInput, input, ({ sql, scope }, sid, { includeArchived }) =>
      Effect.andThen(fin.ensureSeeded(sql, scope, sid), fin.loadAccounts(sql, scope, sid, includeArchived)),
    ),
  "accounts.create": (input: unknown) =>
    handleInSpace(S.CreateAccountInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) =>
      repo.createRow(sql, scope, repo.TABLES.account, sid, data as Row),
    ),
  "accounts.update": (input: unknown) =>
    handle(S.UpdateAccountInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.account, id, patch as Row)),
  "accounts.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.account, id), ok)),

  // ── categories ─────────────────────────────────────────────────────────────────────────────────────────

  "categories.list": (input: unknown) =>
    handleInSpace(S.ListCategoriesInput, input, ({ sql, scope }, sid, { kind }) =>
      Effect.gen(function* () {
        yield* fin.ensureSeeded(sql, scope, sid);
        const r =
          yield* sql<Row>`select * from category where workspace_id = ${scope.workspaceId} and space_id = ${sid} ${kind ? sql`and kind = ${kind}` : sql``}
          order by kind, position, name`;
        return toApiList(r);
      }),
    ),
  "categories.create": (input: unknown) =>
    handleInSpace(S.CreateCategoryInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) =>
      repo.createRow(sql, scope, repo.TABLES.category, sid, data as Row),
    ),
  "categories.update": (input: unknown) =>
    handle(S.UpdateCategoryInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.category, id, patch as Row)),
  "categories.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.category, id), ok)),

  // ── transactions ────────────────────────────────────────────────────────────────────────────────────────

  "transactions.list": (input: unknown) => handleInSpace(S.ListTransactionsInput, input, ({ sql, scope }, _sid, f) => repo.listTxns(sql, scope, f)),
  "transactions.create": (input: unknown) =>
    handleInSpace(S.CreateTxnInput, input, ({ sql, scope }, sid, { spaceId: _, ...d }) =>
      repo.createTxn(sql, scope, sid, d as Schema.Schema.Type<typeof S.CreateTxnInput>),
    ),
  "transactions.update": (input: unknown) => handle(S.UpdateTxnInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateTxn(sql, scope, id, patch)),
  "transactions.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.txn, id), ok)),
  "payees.list": (input: unknown) => handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) => repo.listPayees(sql, scope, sid)),

  // ── budgets ─────────────────────────────────────────────────────────────────────────────────────────────

  "budgets.list": (input: unknown) =>
    handleInSpace(S.MonthInput, input, ({ sql, scope }, sid, { month: m }) =>
      Effect.andThen(fin.ensureSeeded(sql, scope, sid), repo.listBudgets(sql, scope, sid, m ?? currentMonth())),
    ),
  "budgets.set": (input: unknown) =>
    handleInSpace(S.SetBudgetInput, input, ({ sql, scope }, sid, { categoryId, amount }) => repo.setBudget(sql, scope, sid, categoryId, amount)),
  "budgets.delete": (input: unknown) => handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.budget, id), ok)),

  // ── envelopes ───────────────────────────────────────────────────────────────────────────────────────────

  "envelopes.list": (input: unknown) =>
    handleInSpace(S.ListEnvelopesInput, input, ({ sql, scope }, sid, { includeArchived }) => repo.listEnvelopes(sql, scope, sid, includeArchived)),
  "envelopes.create": (input: unknown) =>
    handleInSpace(S.CreateEnvelopeInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) =>
      repo.createRow(sql, scope, repo.TABLES.envelope, sid, data as Row),
    ),
  "envelopes.update": (input: unknown) =>
    handle(S.UpdateEnvelopeInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.envelope, id, patch as Row)),
  "envelopes.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.envelope, id), ok)),
  "envelopes.allocate": (input: unknown) =>
    handle(S.ContributeInput, input, ({ sql, scope }, { id, amount, date, note }) => repo.allocateEnvelope(sql, scope, id, amount, date, note)),
  "envelopes.transfer": (input: unknown) =>
    handleInSpace(S.TransferEnvelopesInput, input, ({ sql, scope }, sid, { fromId, toId, amount, note }) =>
      repo.transferEnvelopes(sql, scope, sid, fromId, toId, amount, note),
    ),
  "envelopes.fill": (input: unknown) => handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) => repo.fillEnvelopes(sql, scope, sid)),
  "envelopes.history": (input: unknown) => handle(S.IdInput, input, ({ sql, scope }, { id }) => repo.envelopeHistory(sql, scope, id)),
  "envelopeAllocations.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.envelope_alloc, id), ok)),

  // ── goals ───────────────────────────────────────────────────────────────────────────────────────────────

  "goals.list": (input: unknown) =>
    handleInSpace(S.ListGoalsInput, input, ({ sql, scope }, sid, { includeArchived }) => repo.listGoals(sql, scope, sid, includeArchived)),
  "goals.create": (input: unknown) =>
    handleInSpace(S.CreateGoalInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) => repo.createRow(sql, scope, repo.TABLES.goal, sid, data as Row)),
  "goals.update": (input: unknown) =>
    handle(S.UpdateGoalInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.goal, id, patch as Row)),
  "goals.delete": (input: unknown) => handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.goal, id), ok)),
  "goals.contribute": (input: unknown) =>
    handle(S.ContributeInput, input, ({ sql, scope }, { id, amount, date, note }) => repo.addContribution(sql, scope, id, amount, date, note)),
  "goals.contributions": (input: unknown) => handle(S.IdInput, input, ({ sql, scope }, { id }) => repo.listContributions(sql, scope, id)),
  "goalContributions.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.goal_contribution, id), ok)),

  // ── holdings & liabilities ──────────────────────────────────────────────────────────────────────────────

  "holdings.list": (input: unknown) =>
    handleInSpace(S.ListHoldingsInput, input, ({ sql, scope }, sid, { assetClass, includeArchived }) =>
      Effect.map(fin.loadHoldings(sql, scope, sid, includeArchived), (all) => {
        const items = assetClass ? all.filter((h) => h.assetClass === assetClass) : all;
        const sum = (xs: readonly Row[], k: string) => round2(xs.reduce((s, x) => s + x[k], 0));
        const byClass = new Map<string, Row[]>();
        for (const h of all) byClass.set(h.assetClass, [...(byClass.get(h.assetClass) ?? []), h]);
        const invested = sum(all, "invested");
        const value = sum(all, "value");
        return {
          items,
          summary: {
            invested,
            value,
            gain: round2(value - invested),
            gainPct: invested > 0 ? round2(((value - invested) / invested) * 100) : 0,
            byClass: [...byClass].map(([cls, xs]) => ({
              assetClass: cls,
              group: fin.assetGroup(cls),
              count: xs.length,
              invested: sum(xs, "invested"),
              value: sum(xs, "value"),
            })),
          },
        };
      }),
    ),
  "holdings.create": (input: unknown) =>
    handleInSpace(S.CreateHoldingInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) =>
      repo.createRow(sql, scope, repo.TABLES.holding, sid, data as Row),
    ),
  "holdings.update": (input: unknown) =>
    handle(S.UpdateHoldingInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.holding, id, patch as Row)),
  "holdings.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.holding, id), ok)),
  "holdings.updatePrices": (input: unknown) =>
    handleInSpace(S.UpdatePricesInput, input, ({ sql, scope }, sid, { prices }) => repo.updatePrices(sql, scope, sid, prices)),
  "holdings.trade": (input: unknown) =>
    handle(S.TradeInput, input, ({ sql, scope }, { id, side, quantity, price, fees, date }) =>
      repo.tradeHolding(sql, scope, id, side, quantity, price, fees ?? 0, date),
    ),
  "holdings.trades": (input: unknown) => handle(S.IdInput, input, ({ sql, scope }, { id }) => repo.listTrades(sql, scope, id)),

  "liabilities.list": (input: unknown) =>
    handleInSpace(S.ListLiabilitiesInput, input, ({ sql, scope }, sid, { includeArchived }) =>
      repo.listAll(sql, scope, repo.TABLES.liability, sid, includeArchived),
    ),
  "liabilities.create": (input: unknown) =>
    handleInSpace(S.CreateLiabilityInput, input, ({ sql, scope }, sid, { spaceId: _, ...data }) =>
      repo.createRow(sql, scope, repo.TABLES.liability, sid, data as Row),
    ),
  "liabilities.update": (input: unknown) =>
    handle(S.UpdateLiabilityInput, input, ({ sql, scope }, { id, ...patch }) => repo.updateRow(sql, scope, repo.TABLES.liability, id, patch as Row)),
  "liabilities.delete": (input: unknown) =>
    handle(S.IdInput, input, ({ sql, scope }, { id }) => Effect.as(repo.deleteRow(sql, scope, repo.TABLES.liability, id), ok)),

  // ── settings & net worth ────────────────────────────────────────────────────────────────────────────────

  "settings.get": (input: unknown) =>
    handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) =>
      fin.loadSettings(sql, scope, sid).pipe(Effect.map((s) => ({ currency: s.currency, networthTarget: s.networthTarget }))),
    ),
  "settings.update": (input: unknown) =>
    handleInSpace(S.UpdateSettingsInput, input, ({ sql, scope }, sid, { currency, networthTarget }) =>
      Effect.gen(function* () {
        const cur = yield* fin.loadSettings(sql, scope, sid);
        const next = { currency: currency ?? cur.currency, target: networthTarget === undefined ? cur.networthTarget : networthTarget };
        yield* repo.saveSettings(sql, scope, sid, next.currency, next.target);
        const s = yield* fin.loadSettings(sql, scope, sid);
        return { currency: s.currency, networthTarget: s.networthTarget };
      }),
    ),

  "networth.get": (input: unknown) =>
    handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) =>
      Effect.gen(function* () {
        const { summary, accounts, holdings, liabilities } = yield* fin.currentNetWorth(sql, scope, sid);
        yield* fin.upsertSnapshot(sql, scope, sid, summary);
        const settings = yield* fin.loadSettings(sql, scope, sid);
        const history =
          yield* sql<Row>`select * from networth_snapshot where workspace_id = ${scope.workspaceId} and space_id = ${sid} order by date limit 1000`;
        const cashHistory = yield* repo.cashHistory(sql, scope, sid);
        const target = settings.networthTarget;
        return {
          ...summary,
          currency: settings.currency,
          target,
          progressPct: target && target > 0 ? round2(Math.max(0, Math.min(100, (summary.netWorth / target) * 100))) : null,
          accounts: accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, includeInNetworth: a.includeInNetworth })),
          loansList: liabilities.map((l) => ({ id: l.id, name: l.name, outstanding: l.outstanding })),
          holdingsCount: holdings.length,
          history: toApiList(history),
          cashHistory,
        };
      }),
    ),
  "networth.snapshot": (input: unknown) =>
    handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) =>
      Effect.flatMap(fin.currentNetWorth(sql, scope, sid), ({ summary }) => Effect.as(fin.upsertSnapshot(sql, scope, sid, summary), summary)),
    ),

  // ── retirement planner ───────────────────────────────────────────────────────────────────────────────────

  "retirement.get": (input: unknown) => handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) => retirementView(sql, scope, sid, {})),
  "retirement.save": (input: unknown) =>
    handleInSpace(S.RetirementInput, input, ({ sql, scope }, sid, { spaceId: _, ...patch }) =>
      Effect.gen(function* () {
        const next = mergePlan(yield* repo.loadRetirementPlan(sql, scope, sid), patch);
        const err = validatePlan(next as RetirementInput);
        if (err) return yield* err;
        yield* repo.saveRetirementPlan(sql, scope, sid, next);
        return yield* retirementView(sql, scope, sid, {});
      }),
    ),
  "retirement.project": (input: unknown) =>
    handleInSpace(S.RetirementInput, input, ({ sql, scope }, sid, { spaceId: _, ...over }) => retirementView(sql, scope, sid, over)),

  // ── finance plan (inputs only; the projection runs client-side) ──────────────────────────────────────────

  "financePlan.get": (input: unknown) =>
    handleInSpace(S.SpaceOnlyInput, input, ({ sql, scope }, sid) => Effect.map(repo.loadFinancePlan(sql, scope, sid), (plan) => ({ plan }))),
  "financePlan.save": (input: unknown) =>
    handleInSpace(S.FinancePlanInput, input, ({ sql, scope }, sid, { spaceId: _, ...patch }) =>
      Effect.gen(function* () {
        const next = { ...(yield* repo.loadFinancePlan(sql, scope, sid)), ...defined(patch) } as typeof repo.FINANCE_PLAN_DEFAULTS;
        if (next.retirementAge <= next.currentAge) return yield* badRequest("retirement age must be above current age");
        if (next.lifeExpectancy <= next.retirementAge) return yield* badRequest("life expectancy must be above retirement age");
        for (const e of next.bigExpenses)
          if (e.yearsFromNow > next.lifeExpectancy - next.currentAge) return yield* badRequest(`"${e.name}" is after life expectancy`);
        yield* repo.saveFinancePlan(sql, scope, sid, next);
        return { plan: yield* repo.loadFinancePlan(sql, scope, sid) };
      }),
    ),
};

// ── helpers ────────────────────────────────────────────────────────────────────────────────────────────────

const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

function mergePlan(current: typeof repo.RETIREMENT_DEFAULTS, patch: Partial<typeof repo.RETIREMENT_DEFAULTS>) {
  return { ...current, ...defined(patch) } as typeof repo.RETIREMENT_DEFAULTS;
}
const validatePlan = (p: RetirementInput) =>
  p.retirementAge <= p.currentAge
    ? badRequest("retirement age must be above current age")
    : p.lifeExpectancy <= p.retirementAge
      ? badRequest("life expectancy must be above retirement age")
      : null;

/** Saved plan + corpus from retirement-flagged holdings (plus PPF/EPF/NPS) + the projection. */
const retirementView = (sql: Db, scope: Scope, sid: string, over: Partial<typeof repo.RETIREMENT_DEFAULTS>) =>
  Effect.gen(function* () {
    const plan = mergePlan(yield* repo.loadRetirementPlan(sql, scope, sid), over);
    const err = validatePlan(plan as RetirementInput);
    if (err) return yield* err;
    const holdings = (yield* fin.loadHoldings(sql, scope, sid)).filter((h) => h.retirement || ["ppf", "epf", "nps"].includes(h.assetClass));
    const invested = holdings.reduce((s, h) => s + h.value, 0);
    const corpus = {
      holdings: holdings.map((h) => ({ id: h.id, name: h.name, assetClass: h.assetClass, value: h.value })),
      invested: round2(invested),
      other: plan.otherCorpus,
      total: round2(invested + plan.otherCorpus),
    };
    return { plan, corpus, projection: projectRetirement(plan as RetirementInput, corpus.total) };
  });

/** Least-squares line through (0..n-1, ys); returns the predictor for index i (clamped at 0). */
function trend(ys: number[]): (i: number) => number {
  const n = ys.length;
  if (n === 0) return () => 0;
  if (n === 1) return () => ys[0];
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  ys.forEach((y, i) => {
    sxy += (i - mx) * (y - my);
    sxx += (i - mx) ** 2;
  });
  const slope = sxx ? sxy / sxx : 0;
  return (i) => Math.max(0, my + slope * (i - mx));
}
