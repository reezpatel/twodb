import { z } from "zod";
import { sql } from "@twodb/core-data/db";
import { route, type Ctx, type RouteDef } from "../lib/route.js";
import { scoped } from "../lib/scope.js";
import { num, toApi } from "../lib/rows.js";
import { badRequest } from "../lib/http.js";
import { anyObject, money, spaceId } from "./schemas.js";

// ── finance planning (calculator inputs, persisted per space) ─────────────
const expenseShape = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  amount: money.pipe(z.number().min(0)),
  yearsFromNow: money.pipe(z.number().min(0).max(150)),
});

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

export const financePlanFields = z.object({
  currentAge: z.number().int().min(14).max(100),
  retirementAge: z.number().int().min(15).max(100),
  lifeExpectancy: z.number().int().min(16).max(120),
  postMonthlySpend: money.pipe(z.number().min(0)),
  currentSavings: money.pipe(z.number().min(0)),
  inflation: money.pipe(z.number().min(0).max(30)),
  stepRate: money.pipe(z.number().min(0).max(50)),
  stepYears: z.number().int().min(1).max(30),
  legacyAmount: money.pipe(z.number().min(0)),
  preReturn: money.pipe(z.number().min(0).max(40)),
  postReturn: money.pipe(z.number().min(0).max(30)),
  bigExpenses: z.array(expenseShape).max(50),
});

type FinancePlan = typeof FINANCE_PLAN_DEFAULTS;

async function loadFinancePlan(ctx: Ctx, sid: string): Promise<FinancePlan> {
  const row = await scoped(ctx.db.selectFrom("finance_plan").selectAll(), ctx, sid).executeTakeFirst();
  if (!row) return { ...FINANCE_PLAN_DEFAULTS, bigExpenses: [] };
  const r = toApi(row) as Record<string, any>;
  return {
    currentAge: r.currentAge,
    retirementAge: r.retirementAge,
    lifeExpectancy: r.lifeExpectancy,
    postMonthlySpend: num(r.postMonthlySpend),
    currentSavings: num(r.currentSavings),
    inflation: num(r.inflation),
    stepRate: num(r.stepRate),
    stepYears: r.stepYears,
    legacyAmount: num(r.legacyAmount),
    preReturn: num(r.preReturn),
    postReturn: num(r.postReturn),
    bigExpenses: Array.isArray(r.bigExpenses) ? r.bigExpenses : [],
  };
}

function validateFinancePlan(p: FinancePlan) {
  if (p.retirementAge <= p.currentAge) throw badRequest("retirement age must be above current age");
  if (p.lifeExpectancy <= p.retirementAge) throw badRequest("life expectancy must be above retirement age");
  for (const e of p.bigExpenses) if (e.yearsFromNow > p.lifeExpectancy - p.currentAge) throw badRequest(`"${e.name}" is after life expectancy`);
}

const financePlanRoutes: RouteDef[] = [
  route({
    name: "getFinancePlan",
    method: "GET",
    path: "/finance-plan",
    description:
      "Saved finance-planning inputs for this space (or defaults): ages, post-retirement spend, current savings, inflation, saving step-up, legacy amount, growth rates and planned big expenses.",
    request: z.object({ spaceId }),
    response: anyObject,
    handler: async (ctx, { spaceId: sid }) => ({ plan: await loadFinancePlan(ctx, sid) }),
  }),
  route({
    name: "saveFinancePlan",
    method: "PUT",
    path: "/finance-plan",
    description: "Saves the finance-planning inputs (partial update; bigExpenses replaces the list). The projection is computed client-side.",
    request: z.object({ spaceId, ...financePlanFields.partial().shape }),
    response: anyObject,
    handler: async (ctx, { spaceId: sid, ...patch }) => {
      const next = { ...(await loadFinancePlan(ctx, sid)), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as FinancePlan;
      validateFinancePlan(next);
      await sql`insert into finance_plan (space_id, workspace_id, current_age, retirement_age, life_expectancy, post_monthly_spend, current_savings, inflation, step_rate, step_years, legacy_amount, pre_return, post_return, big_expenses)
        values (${sid}, ${ctx.workspaceId}, ${next.currentAge}, ${next.retirementAge}, ${next.lifeExpectancy}, ${next.postMonthlySpend}, ${next.currentSavings}, ${next.inflation}, ${next.stepRate}, ${next.stepYears}, ${next.legacyAmount}, ${next.preReturn}, ${next.postReturn}, ${JSON.stringify(next.bigExpenses)}::jsonb)
        on conflict (space_id) do update set current_age = excluded.current_age, retirement_age = excluded.retirement_age, life_expectancy = excluded.life_expectancy,
          post_monthly_spend = excluded.post_monthly_spend, current_savings = excluded.current_savings, inflation = excluded.inflation, step_rate = excluded.step_rate,
          step_years = excluded.step_years, legacy_amount = excluded.legacy_amount, pre_return = excluded.pre_return, post_return = excluded.post_return,
          big_expenses = excluded.big_expenses, updated_at = now()`.execute(ctx.db);
      return { plan: await loadFinancePlan(ctx, sid) };
    },
  }),
];

export const financeRoutes: RouteDef[] = financePlanRoutes;
