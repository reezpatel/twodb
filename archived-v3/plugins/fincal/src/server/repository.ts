import { Effect, type Schema } from "effect";
import type { SqlClient } from "@effect/sql/SqlClient";
import { ulid } from "ulid";
import type { Scope } from "./scope.js";
import { badRequest, notFound } from "./errors.js";
import { num, snake, toApi, toApiList, type Row } from "./rows.js";
import { isoDay, today } from "./dates.js";
import { loadAccounts, type Db } from "./finance.js";
import type * as S from "./schemas.js";

// ---------------------------------------------------------------------------
// Data access. Every statement filters by workspace_id + space_id (a Space is an isolated book);
// rows addressed by bare id are resolved inside the workspace first (`getOwned`), which also
// yields the row's Space for the writes that hang off it.
// ---------------------------------------------------------------------------

/** Converts a camelCase patch to snake_case columns, dropping `undefined` values. */
export const toRow = (data: Record<string, unknown>): Row => {
  const row: Row = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined) row[snake(k)] = v;
  return row;
};

/** Quoted table name. Only code-owned identifiers reach this (the `TABLES` map); anything else is a defect. */
const tableRef = (sql: Db, table: string) => {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`invalid table identifier: ${table}`);
  return sql(table);
};

/** One row of `table` by id inside one Space, or 404. */
export const getOwned = (sql: Db, scope: Scope, table: string, spaceId: string, id: string) =>
  Effect.flatMap(sql<Row>`select * from ${tableRef(sql, table)} where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and id = ${id}`, (rows) =>
    rows[0] ? Effect.succeed(rows[0]) : notFound(table),
  );

/** A row by id anywhere in the workspace (routes addressed by a bare id); its own Space is used for the write. */
export const getByIdInWorkspace = (sql: Db, scope: Scope, table: string, id: string) =>
  Effect.flatMap(sql<Row>`select * from ${tableRef(sql, table)} where workspace_id = ${scope.workspaceId} and id = ${id}`, (rows) =>
    rows[0] ? Effect.succeed(rows[0]) : notFound(table),
  );

/** Asserts a referenced row (account, category, envelope…) belongs to the same Space. */
export const assertOwned = (sql: Db, scope: Scope, table: string, spaceId: string, id: string | null | undefined, label = table) =>
  id
    ? Effect.flatMap(sql`select 1 from ${tableRef(sql, table)} where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and id = ${id}`, (rows) =>
        rows.length ? Effect.void : badRequest(`${label} does not belong to this space`),
      )
    : Effect.void;

// ── generic CRUD (list / create / update / delete on a Space-scoped table) ───────────────────────────────────

export interface CrudTable {
  table: string;
  /** PascalCase name used in the `<what>_not_found` code. */
  singular: string;
  orderBy?: string;
  createdBy?: boolean;
  /** Table has `archived_at`: updates accept `archived`, lists hide archived unless `includeArchived`. */
  archivable?: boolean;
}

const orderClause = (sql: Db, t: CrudTable) =>
  sql.literal(
    `order by ${
      /^[a-z_]+$/.test(t.orderBy ?? "") || !t.orderBy
        ? (t.orderBy ?? "created_at")
        : (() => {
            throw new Error("invalid order column");
          })()
    }`,
  );

export const listAll = (sql: Db, scope: Scope, t: CrudTable, spaceId: string, includeArchived = false) =>
  Effect.map(
    sql<Row>`select * from ${tableRef(sql, t.table)}
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} ${t.archivable && !includeArchived ? sql`and archived_at is null` : sql``}
      ${orderClause(sql, t)}`,
    (rows) => toApiList(rows),
  );

export const createRow = (sql: Db, scope: Scope, t: CrudTable, spaceId: string, data: Row) =>
  Effect.map(
    sql<Row>`insert into ${tableRef(sql, t.table)} ${sql.insert({
      id: ulid(),
      workspace_id: scope.workspaceId,
      space_id: spaceId,
      ...(t.createdBy ? { created_by: scope.userId } : {}),
      ...toRow(data),
    })} returning *`,
    (rows) => toApi(rows[0]),
  );

/** Partial update; `archived` flips `archived_at`. An empty patch returns the row unchanged. */
export const updateRow = (sql: Db, scope: Scope, t: CrudTable, id: string, patch: Row & { archived?: boolean }) =>
  Effect.gen(function* () {
    const { archived, ...data } = patch;
    const existing = yield* getByIdInWorkspace(sql, scope, t.table, id);
    const set = toRow(data as Row);
    if (t.archivable && archived !== undefined) set.archived_at = archived ? new Date() : null;
    if (!Object.keys(set).length) return toApi(existing);
    const r = yield* sql<Row>`update ${tableRef(sql, t.table)} set ${sql.update(set)} where id = ${id} and workspace_id = ${scope.workspaceId} returning *`;
    return toApi(r[0]);
  });

export const deleteRow = (sql: Db, scope: Scope, t: CrudTable, id: string) =>
  Effect.andThen(
    getByIdInWorkspace(sql, scope, t.table, id),
    sql`delete from ${tableRef(sql, t.table)} where id = ${id} and workspace_id = ${scope.workspaceId}`,
  );

export const TABLES = {
  account: { table: "account", singular: "account", createdBy: true, archivable: true },
  category: { table: "category", singular: "category" },
  envelope: { table: "envelope", singular: "envelope", archivable: true },
  goal: { table: "goal", singular: "goal", archivable: true },
  holding: { table: "holding", singular: "holding", createdBy: true, archivable: true },
  liability: { table: "liability", singular: "liability", archivable: true },
  txn: { table: "txn", singular: "txn" },
  budget: { table: "budget", singular: "budget" },
  envelope_alloc: { table: "envelope_alloc", singular: "envelope_alloc" },
  goal_contribution: { table: "goal_contribution", singular: "goal_contribution" },
} as const satisfies Record<string, CrudTable>;

// ── transactions ───────────────────────────────────────────────────────────

/** Validates the foreign references of a transaction and its transfer semantics. */
export interface TxnRefs {
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  envelopeId?: string | null;
  kind: string;
}

export const validateTxn = (sql: Db, scope: Scope, spaceId: string, d: TxnRefs) =>
  Effect.gen(function* () {
    yield* assertOwned(sql, scope, "account", spaceId, d.accountId, "account");
    yield* assertOwned(sql, scope, "account", spaceId, d.toAccountId, "destination account");
    yield* assertOwned(sql, scope, "category", spaceId, d.categoryId, "category");
    yield* assertOwned(sql, scope, "envelope", spaceId, d.envelopeId, "envelope");
    if (d.kind === "transfer") {
      if (!d.toAccountId) return yield* badRequest("transfers need a destination account");
      if (d.toAccountId === d.accountId) return yield* badRequest("source and destination account must differ");
    }
  });

export const createTxn = (sql: Db, scope: Scope, spaceId: string, d: Schema.Schema.Type<typeof S.CreateTxnInput>) =>
  Effect.gen(function* () {
    const data: TxnRefs & Schema.Schema.Type<typeof S.CreateTxnInput> = {
      ...d,
      categoryId: d.categoryId ?? null,
      toAccountId: d.toAccountId ?? null,
      envelopeId: d.envelopeId ?? null,
    };
    if (data.kind === "transfer") {
      data.categoryId = null;
      data.envelopeId = null;
    } else data.toAccountId = null;
    yield* validateTxn(sql, scope, spaceId, data);
    const r = yield* sql<Row>`insert into txn ${sql.insert({
      id: ulid(),
      workspace_id: scope.workspaceId,
      space_id: spaceId,
      created_by: scope.userId,
      account_id: data.accountId,
      kind: data.kind,
      amount: data.amount,
      date: data.date,
      category_id: data.categoryId,
      to_account_id: data.toAccountId,
      payee: data.payee ?? null,
      note: data.note ?? null,
      method: data.method ?? null,
      tags: d.tags ?? [],
      envelope_id: data.envelopeId,
    })} returning *`;
    return toApi(r[0]);
  });

export const updateTxn = (sql: Db, scope: Scope, id: string, patch: Partial<Schema.Schema.Type<typeof S.CreateTxnInput>>) =>
  Effect.gen(function* () {
    const ex = yield* getByIdInWorkspace(sql, scope, "txn", id);
    const merged: Record<string, any> = {
      accountId: ex.account_id,
      kind: ex.kind,
      toAccountId: ex.to_account_id,
      categoryId: ex.category_id,
      envelopeId: ex.envelope_id,
      ...patch,
    };
    if (merged.kind === "transfer") {
      merged.categoryId = null;
      merged.envelopeId = null;
    } else merged.toAccountId = null;
    yield* validateTxn(sql, scope, ex.space_id, merged as TxnRefs);
    const set: Row = {};
    for (const [k, v] of Object.entries({ ...patch, categoryId: merged.categoryId, envelopeId: merged.envelopeId, toAccountId: merged.toAccountId }))
      if (v !== undefined) set[snake(k)] = v;
    const r = yield* sql<Row>`update txn set ${sql.update(set)} where id = ${id} and workspace_id = ${scope.workspaceId} returning *`;
    return toApi(r[0]);
  });

export const listTxns = (sql: Db, scope: Scope, f: Schema.Schema.Type<typeof S.ListTransactionsInput>) =>
  Effect.gen(function* () {
    const like = f.q ? `%${f.q.replace(/[%_]/g, "\\$&")}%` : null;
    // every column is qualified: the item query joins account/category/envelope, which carry the same names
    const where = sql`t.workspace_id = ${scope.workspaceId} and t.space_id = ${f.spaceId}
      ${f.from ? sql`and t.date >= ${f.from}` : sql``}
      ${f.to ? sql`and t.date <= ${f.to}` : sql``}
      ${f.accountId ? sql`and (t.account_id = ${f.accountId} or t.to_account_id = ${f.accountId})` : sql``}
      ${f.categoryId ? sql`and t.category_id = ${f.categoryId}` : sql``}
      ${f.envelopeId ? sql`and t.envelope_id = ${f.envelopeId}` : sql``}
      ${f.kind ? sql`and t.kind = ${f.kind}` : sql``}
      ${f.method ? sql`and t.method = ${f.method}` : sql``}
      ${f.tag ? sql`and ${f.tag} = any(t.tags)` : sql``}
      ${like ? sql`and (t.payee ilike ${like} or t.note ilike ${like})` : sql``}`;
    const rowsQ = sql<Row>`
      select t.*, a.name as account_name, a.type as account_type, c.name as category_name, c.color as category_color,
        ta.name as to_account_name, e.name as envelope_name
      from txn t
      left join account a on a.id = t.account_id
      left join account ta on ta.id = t.to_account_id
      left join category c on c.id = t.category_id
      left join envelope e on e.id = t.envelope_id
      where ${where}
      order by t.date desc, t.created_at desc
      limit ${f.limit ?? 200} offset ${f.offset ?? 0}`;
    const aggQ = sql<Row>`
      select count(*) as n,
        coalesce(sum(case when t.kind = 'income' then t.amount end), 0) as income,
        coalesce(sum(case when t.kind = 'expense' then t.amount end), 0) as expense
      from txn t where ${where}`;
    const [items, agg] = yield* Effect.all([rowsQ, aggQ]);
    return { items: toApiList([...items]), total: Number(agg[0]?.n ?? 0), income: num(agg[0]?.income), expense: num(agg[0]?.expense) };
  });

export const listPayees = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(
    Effect.all([
      sql<{
        v: string;
      }>`select payee as v from txn where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and payee is not null group by payee order by count(*) desc limit 200`,
      sql<{
        v: string;
      }>`select tag as v from (select unnest(tags) as tag from txn where workspace_id = ${scope.workspaceId} and space_id = ${spaceId}) x group by tag order by count(*) desc limit 100`,
    ]),
    ([p, t]) => ({ payees: p.map((r) => r.v), tags: t.map((r) => r.v) }),
  );

// ── budgets ────────────────────────────────────────────────────────────────

export const listBudgets = (sql: Db, scope: Scope, spaceId: string, mo: string) =>
  Effect.gen(function* () {
    const [from, to] = monthRange(mo);
    const spent = yield* sql<{ category_id: string | null; s: string }>`
      select category_id, sum(amount) as s from txn
       where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and kind = 'expense' and date >= ${from} and date < ${to}
       group by category_id`;
    const spentBy = new Map(spent.map((r) => [r.category_id, num(r.s)]));
    const cats =
      yield* sql<Row>`select * from category where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and kind = 'expense' order by position`;
    const budgets = yield* sql<Row>`select * from budget where workspace_id = ${scope.workspaceId} and space_id = ${spaceId}`;
    const byCat = new Map(budgets.map((b) => [b.category_id, b]));
    const items = cats
      .filter((c) => byCat.has(c.id))
      .map((c) => {
        const b = byCat.get(c.id)!;
        const s = spentBy.get(c.id) ?? 0;
        const amount = num(b.amount);
        return {
          id: b.id,
          categoryId: c.id,
          categoryName: c.name,
          color: c.color,
          amount,
          spent: round2(s),
          remaining: round2(amount - s),
          pct: amount > 0 ? round2((s / amount) * 100) : s > 0 ? 100 : 0,
        };
      });
    const unbudgeted = cats
      .filter((c) => !byCat.has(c.id) && (spentBy.get(c.id) ?? 0) > 0)
      .map((c) => ({ categoryId: c.id, categoryName: c.name, color: c.color, spent: round2(spentBy.get(c.id) ?? 0) }));
    const uncategorized = spentBy.get(null) ?? 0;
    if (uncategorized > 0) unbudgeted.push({ categoryId: null, categoryName: "Uncategorized", color: "#9ca3af", spent: round2(uncategorized) });
    const budget = items.reduce((s, i) => s + i.amount, 0);
    const spentIn = items.reduce((s, i) => s + i.spent, 0);
    return {
      month: mo,
      items,
      unbudgeted,
      totals: {
        budget: round2(budget),
        spent: round2(spentIn),
        remaining: round2(budget - spentIn),
        unbudgetedSpent: round2(unbudgeted.reduce((s, u) => s + u.spent, 0)),
      },
    };
  });

export const setBudget = (sql: Db, scope: Scope, spaceId: string, categoryId: string, amount: number) =>
  Effect.gen(function* () {
    yield* assertOwned(sql, scope, "category", spaceId, categoryId, "category");
    const r =
      yield* sql<Row>`insert into budget ${sql.insert({ id: ulid(), workspace_id: scope.workspaceId, space_id: spaceId, category_id: categoryId, amount })}
      on conflict (space_id, category_id) do update set amount = excluded.amount
      returning *`;
    return toApi(r[0]);
  });

const round2 = (n: number) => Math.round(n * 100) / 100;
function monthRange(month: string): [string, string] {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return [`${month}-01`, `${next}-01`];
}

// ── envelopes ──────────────────────────────────────────────────────────────

export const listEnvelopes = (sql: Db, scope: Scope, spaceId: string, includeArchived = false) =>
  Effect.gen(function* () {
    const r = yield* sql<Row>`
      select e.*,
        coalesce((select sum(amount) from envelope_alloc a where a.envelope_id = e.id), 0) as funded,
        coalesce((select sum(amount) from txn t where t.envelope_id = e.id and t.kind = 'expense'), 0) as spent
      from envelope e where e.workspace_id = ${scope.workspaceId} and e.space_id = ${spaceId} ${includeArchived ? sql`` : sql`and e.archived_at is null`}
      order by e.created_at`;
    const items = r.map((e) => {
      const funded = num(e.funded);
      const spent = num(e.spent);
      const balance = round2(funded - spent);
      const target = e.target === null ? null : num(e.target);
      return { ...toApi(e), funded: round2(funded), spent: round2(spent), balance, pct: target && target > 0 ? round2((balance / target) * 100) : null };
    });
    const accounts = yield* loadAccounts(sql, scope, spaceId);
    const spendable = accounts.filter((a) => a.type !== "credit_card" && a.includeInNetworth).reduce((s, a) => s + a.balance, 0);
    const totalBalance = round2(items.reduce((s, e) => s + e.balance, 0));
    return { items, totalBalance, unallocated: round2(spendable - totalBalance) };
  });

export const allocateEnvelope = (sql: Db, scope: Scope, id: string, amount: number, date?: string, note?: string) =>
  Effect.flatMap(getByIdInWorkspace(sql, scope, "envelope", id), (env) =>
    Effect.map(
      sql<Row>`insert into envelope_alloc ${sql.insert({
        id: ulid(),
        workspace_id: scope.workspaceId,
        space_id: env.space_id,
        envelope_id: id,
        amount,
        date: date ?? today(),
        note: note ?? null,
        created_by: scope.userId,
      })} returning *`,
      (rows) => toApi(rows[0]),
    ),
  );

export const transferEnvelopes = (sql: Db, scope: Scope, spaceId: string, fromId: string, toId: string, amount: number, note?: string) =>
  Effect.gen(function* () {
    if (fromId === toId) return yield* badRequest("pick two different envelopes");
    yield* assertOwned(sql, scope, "envelope", spaceId, fromId);
    yield* assertOwned(sql, scope, "envelope", spaceId, toId);
    const base = { workspace_id: scope.workspaceId, space_id: spaceId, date: today(), note: note ?? "Envelope transfer", created_by: scope.userId };
    yield* sql`insert into envelope_alloc ${sql.insert([
      { id: ulid(), envelope_id: fromId, amount: -amount, ...base },
      { id: ulid(), envelope_id: toId, amount, ...base },
    ])}`;
    return { ok: true as const };
  });

export const fillEnvelopes = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.gen(function* () {
    const envs =
      yield* sql<Row>`select * from envelope where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and archived_at is null and monthly_fill > 0`;
    if (!envs.length) return { filled: 0, total: 0 };
    yield* sql`insert into envelope_alloc ${sql.insert(
      envs.map((e) => ({
        id: ulid(),
        workspace_id: scope.workspaceId,
        space_id: spaceId,
        envelope_id: e.id,
        amount: e.monthly_fill,
        date: today(),
        note: "Monthly fill",
        created_by: scope.userId,
      })),
    )}`;
    return { filled: envs.length, total: round2(envs.reduce((s: number, e) => s + num(e.monthly_fill), 0)) };
  });

export const envelopeHistory = (sql: Db, scope: Scope, id: string) =>
  Effect.flatMap(getByIdInWorkspace(sql, scope, "envelope", id), (env) =>
    Effect.map(
      Effect.all([
        sql<Row>`select * from envelope_alloc where envelope_id = ${id} order by date desc, created_at desc limit 200`,
        sql<Row>`select * from txn where workspace_id = ${scope.workspaceId} and space_id = ${env.space_id} and envelope_id = ${id} order by date desc limit 200`,
      ]),
      ([allocations, expenses]) => ({ allocations: toApiList([...allocations]), expenses: toApiList([...expenses]) }),
    ),
  );

// ── goals ──────────────────────────────────────────────────────────────────

export const listGoals = (sql: Db, scope: Scope, spaceId: string, includeArchived = false) =>
  Effect.map(
    sql<Row>`
      select g.*, coalesce((select sum(amount) from goal_contribution c where c.goal_id = g.id), 0) as saved
      from goal g where g.workspace_id = ${scope.workspaceId} and g.space_id = ${spaceId} ${includeArchived ? sql`` : sql`and g.archived_at is null`}
      order by g.created_at`,
    (rows) =>
      rows.map((g) => {
        const saved = num(g.saved);
        const target = num(g.target_amount);
        const pct = target > 0 ? round2((saved / target) * 100) : 0;
        const monthlyNeeded =
          g.target_date && saved < target
            ? (() => {
                // pg returns `date` as a local-midnight Date → ISO day (never `String(date)`, which is not ISO)
                const months = Math.max(1, monthsUntil(g.target_date instanceof Date ? isoDay(g.target_date) : String(g.target_date).slice(0, 10)));
                return round2((target - saved) / months);
              })()
            : null;
        return { ...toApi(g), saved: round2(saved), pct, monthlyNeeded };
      }),
  );

export const addContribution = (sql: Db, scope: Scope, id: string, amount: number, date?: string, note?: string) =>
  Effect.flatMap(getByIdInWorkspace(sql, scope, "goal", id), (g) =>
    Effect.map(
      sql<Row>`insert into goal_contribution ${sql.insert({
        id: ulid(),
        workspace_id: scope.workspaceId,
        space_id: g.space_id,
        goal_id: id,
        amount,
        date: date ?? today(),
        note: note ?? null,
        created_by: scope.userId,
      })} returning *`,
      (rows) => toApi(rows[0]),
    ),
  );

export const listContributions = (sql: Db, scope: Scope, id: string) =>
  Effect.andThen(
    getByIdInWorkspace(sql, scope, "goal", id),
    Effect.map(sql<Row>`select * from goal_contribution where goal_id = ${id} order by date desc, created_at desc`, (rows) => toApiList(rows)),
  );

/** Whole months from the current month up to (excluding) the target month, minimum 1. */
function monthsUntil(target: string): number {
  const [ty, tm] = target.split("-").map(Number);
  const now = new Date();
  return (ty - now.getFullYear()) * 12 + (tm - 1 - now.getMonth());
}

// ── holdings ───────────────────────────────────────────────────────────────

export const updatePrices = (sql: Db, scope: Scope, spaceId: string, prices: readonly { id: string; price: number }[]) =>
  Effect.map(
    Effect.all(
      prices.map(
        (p) =>
          sql<{ id: string }>`update holding set current_price = ${p.price}, price_updated_at = now()
          where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and id = ${p.id}
          returning id`,
      ),
    ),
    (rs) => ({ updated: rs.reduce((s, r) => s + r.length, 0) }),
  );

export const tradeHolding = (sql: Db, scope: Scope, id: string, side: "buy" | "sell", quantity: number, price: number, fees: number, date?: string) =>
  Effect.gen(function* () {
    const h = yield* getByIdInWorkspace(sql, scope, "holding", id);
    const q = num(h.quantity);
    const avg = num(h.avg_cost);
    const f = fees ?? 0;
    let newQty = q;
    let newAvg = avg;
    if (side === "buy") {
      newQty = q + quantity;
      newAvg = (q * avg + quantity * price + f) / newQty;
    } else {
      if (quantity > q + 1e-9) return yield* badRequest(`cannot sell ${quantity}; only ${q} held`);
      newQty = Math.max(0, q - quantity);
    }
    yield* sql`insert into holding_trade ${sql.insert({
      id: ulid(),
      workspace_id: scope.workspaceId,
      space_id: h.space_id,
      holding_id: id,
      side,
      quantity,
      price,
      fees: f,
      date: date ?? today(),
      created_by: scope.userId,
    })}`;
    const r = yield* sql<Row>`update holding set quantity = ${newQty}, avg_cost = ${newAvg}, current_price = ${price}, price_updated_at = now()
      where id = ${id} returning *`;
    return toApi(r[0]);
  });

export const listTrades = (sql: Db, scope: Scope, id: string) =>
  Effect.andThen(
    getByIdInWorkspace(sql, scope, "holding", id),
    Effect.map(sql<Row>`select * from holding_trade where holding_id = ${id} order by date desc, created_at desc`, (rows) => toApiList(rows)),
  );

// ── settings / net worth ───────────────────────────────────────────────────

export const saveSettings = (sql: Db, scope: Scope, spaceId: string, currency: string, target: number | null) =>
  sql`insert into space_setting (space_id, workspace_id, currency, networth_target) values (${spaceId}, ${scope.workspaceId}, ${currency}, ${target})
    on conflict (space_id) do update set currency = excluded.currency, networth_target = excluded.networth_target, updated_at = now()`;

/** Net cash position (all counted accounts, cards negative) at each month-end, rebuilt from transactions. */
export const cashHistory = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.gen(function* () {
    const open = yield* sql<{ s: string }>`select coalesce(sum(opening_balance),0) as s from account
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and include_in_networth and archived_at is null`;
    const monthly = yield* sql<{ m: string; d: string }>`
      select to_char(t.date, 'YYYY-MM') as m, sum(case t.kind when 'income' then t.amount when 'expense' then -t.amount else 0 end) as d
        from txn t join account a on a.id = t.account_id
       where t.workspace_id = ${scope.workspaceId} and t.space_id = ${spaceId} and a.include_in_networth and a.archived_at is null
       group by 1 order by 1`;
    const net = new Map(monthly.map((r) => [r.m, num(r.d)]));
    let running = num(open[0]?.s);
    const first = monthly[0]?.m;
    const out: { month: string; balance: number }[] = [];
    const current = today().slice(0, 7);
    if (first) {
      for (let m = first; m <= current; m = addMonthsLocal(m, 1)) {
        running += net.get(m) ?? 0;
        out.push({ month: m, balance: round2(running) });
      }
    }
    return out.slice(-12);
  });

function addMonthsLocal(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

// ── retirement / finance plan (one row per Space) ──────────────────────────

export const RETIREMENT_DEFAULTS = {
  currentAge: 30,
  retirementAge: 60,
  lifeExpectancy: 85,
  monthlyExpense: 50000,
  inflation: 6,
  preReturn: 11,
  postReturn: 8,
  monthlySaving: 20000,
  stepUp: 5,
  otherCorpus: 0,
};

export const loadRetirementPlan = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(sql<Row>`select * from retirement_plan where space_id = ${spaceId} and workspace_id = ${scope.workspaceId}`, (rows) =>
    rows[0] ? (toApi(rows[0]) as typeof RETIREMENT_DEFAULTS & Row) : { ...RETIREMENT_DEFAULTS, saved: false },
  );

export const saveRetirementPlan = (sql: Db, scope: Scope, spaceId: string, p: typeof RETIREMENT_DEFAULTS) =>
  sql`insert into retirement_plan (space_id, workspace_id, current_age, retirement_age, life_expectancy, monthly_expense, inflation, pre_return, post_return, monthly_saving, step_up, other_corpus)
    values (${spaceId}, ${scope.workspaceId}, ${p.currentAge}, ${p.retirementAge}, ${p.lifeExpectancy}, ${p.monthlyExpense}, ${p.inflation}, ${p.preReturn}, ${p.postReturn}, ${p.monthlySaving}, ${p.stepUp}, ${p.otherCorpus})
    on conflict (space_id) do update set current_age = excluded.current_age, retirement_age = excluded.retirement_age, life_expectancy = excluded.life_expectancy,
      monthly_expense = excluded.monthly_expense, inflation = excluded.inflation, pre_return = excluded.pre_return, post_return = excluded.post_return,
      monthly_saving = excluded.monthly_saving, step_up = excluded.step_up, other_corpus = excluded.other_corpus, updated_at = now()`;

export const FINANCE_PLAN_DEFAULTS = {
  currentAge: 30,
  retirementAge: 60,
  lifeExpectancy: 85,
  postMonthlySpend: 50000,
  currentSavings: 0,
  inflation: 6,
  stepRate: 10,
  stepYears: 2,
  legacyAmount: 10000000,
  preReturn: 11,
  postReturn: 8,
  bigExpenses: [] as { id: string; name: string; amount: number; yearsFromNow: number }[],
};

export const loadFinancePlan = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(sql<Row>`select * from finance_plan where space_id = ${spaceId} and workspace_id = ${scope.workspaceId}`, (rows) => {
    if (!rows[0]) return { ...FINANCE_PLAN_DEFAULTS, bigExpenses: [] };
    const x = toApi(rows[0]) as Row;
    return {
      currentAge: x.currentAge,
      retirementAge: x.retirementAge,
      lifeExpectancy: x.lifeExpectancy,
      postMonthlySpend: num(x.postMonthlySpend),
      currentSavings: num(x.currentSavings),
      inflation: num(x.inflation),
      stepRate: num(x.stepRate),
      stepYears: x.stepYears,
      legacyAmount: num(x.legacyAmount),
      preReturn: num(x.preReturn),
      postReturn: num(x.postReturn),
      bigExpenses: Array.isArray(x.bigExpenses) ? x.bigExpenses : [],
    };
  });

export const saveFinancePlan = (sql: Db, scope: Scope, spaceId: string, p: typeof FINANCE_PLAN_DEFAULTS) =>
  sql`insert into finance_plan (space_id, workspace_id, current_age, retirement_age, life_expectancy, post_monthly_spend, current_savings, inflation, step_rate, step_years, legacy_amount, pre_return, post_return, big_expenses)
    values (${spaceId}, ${scope.workspaceId}, ${p.currentAge}, ${p.retirementAge}, ${p.lifeExpectancy}, ${p.postMonthlySpend}, ${p.currentSavings}, ${p.inflation}, ${p.stepRate}, ${p.stepYears}, ${p.legacyAmount}, ${p.preReturn}, ${p.postReturn}, ${JSON.stringify(p.bigExpenses)}::jsonb)
    on conflict (space_id) do update set current_age = excluded.current_age, retirement_age = excluded.retirement_age, life_expectancy = excluded.life_expectancy,
      post_monthly_spend = excluded.post_monthly_spend, current_savings = excluded.current_savings, inflation = excluded.inflation, step_rate = excluded.step_rate,
      step_years = excluded.step_years, legacy_amount = excluded.legacy_amount, pre_return = excluded.pre_return, post_return = excluded.post_return,
      big_expenses = excluded.big_expenses, updated_at = now()`;
