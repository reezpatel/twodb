import { Effect } from "effect";
import type { SqlClient } from "@effect/sql/SqlClient";
import { ulid } from "ulid";
import { num, round2, toApi, type Row } from "./rows.js";
import { valueHolding } from "./valuation.js";
import type { Scope } from "./scope.js";

export type Db = SqlClient;

// ── accounts ───────────────────────────────────────────────────────────────

/** Accounts with live balance (opening + income − expense ± transfers). Credit-card balance is negative when money is owed. */
export const loadAccounts = (sql: Db, scope: Scope, spaceId: string, includeArchived = false) =>
  Effect.map(
    sql<Row>`
      with moves as (
        select account_id as aid, case kind when 'income' then amount else -amount end as d
          from txn where workspace_id = ${scope.workspaceId} and space_id = ${spaceId}
        union all
        select to_account_id, amount from txn
          where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and kind = 'transfer' and to_account_id is not null
      )
      select a.*, a.opening_balance + coalesce((select sum(d) from moves where aid = a.id), 0) as balance
        from account a
       where a.workspace_id = ${scope.workspaceId} and a.space_id = ${spaceId} ${includeArchived ? sql`` : sql`and a.archived_at is null`}
       order by a.created_at`,
    (rows) =>
      rows.map((r) => {
        const balance = round2(num(r.balance));
        const out: Row = { ...toApi(r), balance };
        if (r.type === "credit_card") {
          const due = Math.max(0, -balance);
          out.due = round2(due);
          out.available = r.credit_limit === null ? null : round2(num(r.credit_limit) - due);
          out.utilizationPct = r.credit_limit && num(r.credit_limit) > 0 ? round2((due / num(r.credit_limit)) * 100) : null;
        }
        return out;
      }),
  );

// ── holdings ───────────────────────────────────────────────────────────────

export const loadHoldings = (sql: Db, scope: Scope, spaceId: string, includeArchived = false) =>
  Effect.map(
    sql<Row>`select * from holding
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} ${includeArchived ? sql`` : sql`and archived_at is null`}
      order by created_at`,
    (rows) => rows.map((r) => ({ ...toApi(r), ...valueHolding(r) }) as Row),
  );

export const loadLiabilities = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(
    sql<Row>`select * from liability
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and archived_at is null
      order by created_at`,
    (rows) => rows.map((r) => toApi(r) as Row),
  );

export const assetGroup = (cls: string) =>
  cls === "stock" || cls === "etf"
    ? "Equity"
    : cls === "mutual_fund"
      ? "Mutual funds"
      : ["gold", "silver", "platinum"].includes(cls)
        ? "Metals"
        : ["fd", "rd", "bond"].includes(cls)
          ? "Fixed income"
          : ["ppf", "epf", "nps"].includes(cls)
            ? "Retirement funds"
            : cls === "crypto"
              ? "Crypto"
              : cls === "real_estate"
                ? "Real estate"
                : "Other";

export interface NetWorth {
  assets: number;
  liabilities: number;
  netWorth: number;
  cash: number;
  investments: number;
  cardDues: number;
  loans: number;
  byGroup: { name: string; value: number }[];
}

/** Net worth from live balances, holding valuations and liabilities. */
export function summarize(accounts: readonly Row[], holdings: readonly Row[], liabilities: readonly Row[]): NetWorth {
  const counted = accounts.filter((a) => a.includeInNetworth);
  const cash = counted.reduce((s, a) => s + Math.max(0, a.balance), 0);
  const cardDues = counted.reduce((s, a) => s + Math.max(0, -a.balance), 0);
  const groups = new Map<string, number>();
  for (const h of holdings) groups.set(assetGroup(h.assetClass), (groups.get(assetGroup(h.assetClass)) ?? 0) + h.value);
  const investments = holdings.reduce((s, h) => s + h.value, 0);
  const loans = liabilities.reduce((s, l) => s + l.outstanding, 0);
  const assets = cash + investments;
  const liab = cardDues + loans;
  return {
    assets: round2(assets),
    liabilities: round2(liab),
    netWorth: round2(assets - liab),
    cash: round2(cash),
    investments: round2(investments),
    cardDues: round2(cardDues),
    loans: round2(loans),
    byGroup: [...(cash > 0 ? [{ name: "Cash & bank", value: round2(cash) }] : []), ...[...groups].map(([name, value]) => ({ name, value: round2(value) }))],
  };
}

/** Accounts, holdings, liabilities and the net-worth summary — three independent reads, run concurrently. */
export const currentNetWorth = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(
    Effect.all([loadAccounts(sql, scope, spaceId), loadHoldings(sql, scope, spaceId), loadLiabilities(sql, scope, spaceId)]),
    ([accounts, holdings, liabilities]) => ({
      accounts,
      holdings,
      liabilities,
      summary: summarize(accounts, holdings, liabilities),
    }),
  );

/** One snapshot per day, overwritten as the day progresses. */
export const upsertSnapshot = (sql: Db, scope: Scope, spaceId: string, s: NetWorth) =>
  sql`
    insert into networth_snapshot (space_id, workspace_id, date, assets, liabilities, net_worth, breakdown)
    values (${spaceId}, ${scope.workspaceId}, current_date, ${s.assets}, ${s.liabilities}, ${s.netWorth}, ${JSON.stringify({ byGroup: s.byGroup, cash: s.cash, investments: s.investments, cardDues: s.cardDues, loans: s.loans })}::jsonb)
    on conflict (space_id, date) do update set assets = excluded.assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth, breakdown = excluded.breakdown`;

// ── settings ───────────────────────────────────────────────────────────────

export interface Settings {
  currency: string;
  networthTarget: number | null;
}

export const loadSettings = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(sql<Row>`select currency, networth_target from space_setting where space_id = ${spaceId} and workspace_id = ${scope.workspaceId}`, (rows) => ({
    currency: rows[0]?.currency ?? "INR",
    networthTarget: rows[0] && rows[0].networth_target !== null && rows[0].networth_target !== undefined ? num(rows[0].networth_target) : null,
  }));

// ── seeding ────────────────────────────────────────────────────────────────

export const DEFAULT_CATEGORIES: { name: string; kind: "expense" | "income"; color: string }[] = [
  { name: "Groceries", kind: "expense", color: "#22c55e" },
  { name: "Dining out", kind: "expense", color: "#f97316" },
  { name: "Rent & housing", kind: "expense", color: "#6366f1" },
  { name: "Utilities & bills", kind: "expense", color: "#0ea5e9" },
  { name: "Transport & fuel", kind: "expense", color: "#eab308" },
  { name: "Shopping", kind: "expense", color: "#ec4899" },
  { name: "Health", kind: "expense", color: "#ef4444" },
  { name: "Education", kind: "expense", color: "#8b5cf6" },
  { name: "Entertainment", kind: "expense", color: "#14b8a6" },
  { name: "Travel", kind: "expense", color: "#06b6d4" },
  { name: "Insurance", kind: "expense", color: "#64748b" },
  { name: "EMI & loans", kind: "expense", color: "#b45309" },
  { name: "Subscriptions", kind: "expense", color: "#a855f7" },
  { name: "Gifts & donations", kind: "expense", color: "#f43f5e" },
  { name: "Other", kind: "expense", color: "#9ca3af" },
  { name: "Salary", kind: "income", color: "#16a34a" },
  { name: "Business", kind: "income", color: "#0d9488" },
  { name: "Interest & dividends", kind: "income", color: "#2563eb" },
  { name: "Rental", kind: "income", color: "#7c3aed" },
  { name: "Refunds", kind: "income", color: "#ca8a04" },
  { name: "Other income", kind: "income", color: "#9ca3af" },
];

/**
 * First touch of a Space seeds the default categories (once; deleting them later never re-seeds).
 * The flag flip and the inserts share one transaction so two concurrent first reads cannot double-seed.
 */
export const ensureSeeded = (sql: Db, scope: Scope, spaceId: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const res = yield* sql<{ seeded: boolean }>`
        insert into space_setting (space_id, workspace_id, seeded) values (${spaceId}, ${scope.workspaceId}, true)
        on conflict (space_id) do update set seeded = true where space_setting.seeded = false
        returning seeded`;
      if (!res.length) return;
      yield* sql`insert into category ${sql.insert(
        DEFAULT_CATEGORIES.map((c, i) => ({
          id: ulid(),
          workspace_id: scope.workspaceId,
          space_id: spaceId,
          name: c.name,
          kind: c.kind,
          color: c.color,
          position: i,
        })),
      )} on conflict do nothing`;
    }),
  );
