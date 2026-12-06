#!/usr/bin/env tsx
/** Sanity checks for webapp/src/lib/plan.ts — run: `pnpm --filter @twodb/app-fincal tsx scripts/plan-check.ts` */
import { contributionAt, simulatePlan, solvePlan, type PlanInput, type PlanSuccess } from "../webapp/src/lib/plan.ts";

const ok = (r: ReturnType<typeof solvePlan>): PlanSuccess => {
  if (!r.valid) throw new Error(r.error);
  return r;
};

const base: PlanInput = {
  currentAge: 30,
  retirementAge: 60,
  lifeExpectancy: 85,
  postMonthlySpend: 50000,
  currentSavings: 1000000,
  inflation: 6,
  stepRate: 10,
  stepYears: 2,
  legacyAmount: 10000000,
  preReturn: 11,
  postReturn: 8,
  bigExpenses: [],
};
const r = (n: number) => Math.round(n);
let failures = 0;
const check = (name: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "✔" : "✘"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!cond) failures++;
};

// 1. End balance lands exactly on the legacy target.
const plan = ok(solvePlan(base, 2026));
const target = base.legacyAmount * Math.pow(1.06, 55);
check("end balance == legacy target", Math.abs(plan.balances.at(-1)! - target) < 1, `end ${r(plan.balances.at(-1)!)} vs target ${r(target)}`);
check("monthly saving is positive", plan.monthlySaving > 0, `${r(plan.monthlySaving)}/mo`);

// 2. Step-up: contribution jumps every 2 years.
check("contribution steps every 2 years", contributionAt(1000, 23, 10, 2) === 1000 && Math.abs(contributionAt(1000, 24, 10, 2) - 1100) < 1e-9);
check(
  "final monthly saving reflects step-ups",
  Math.abs(plan.finalMonthlySaving - plan.monthlySaving * Math.pow(1.1, 14)) < 1e-6,
  `final ${r(plan.finalMonthlySaving)}`,
);

// 3. Linearity: end(base) is affine in base.
const e0 = simulatePlan(base, 0, 2026).end,
  e1 = simulatePlan(base, 1, 2026).end,
  e5 = simulatePlan(base, 5, 2026).end;
check("end balance is affine in the contribution", Math.abs(e5 - (e0 + 5 * (e1 - e0))) < 1e-6 * Math.max(1, Math.abs(e5)));

// 4. A big expense before retirement increases the required saving; one in retirement does too.
const pre = solvePlan({ ...base, bigExpenses: [{ id: "a", name: "House", amount: 2000000, yearsFromNow: 10 }] }, 2026);
const post = solvePlan({ ...base, bigExpenses: [{ id: "b", name: "Gift", amount: 2000000, yearsFromNow: 40 }] }, 2026);
check("big expense before retirement raises saving", pre.valid && pre.monthlySaving > plan.monthlySaving, `+${r(pre.monthlySaving - plan.monthlySaving)}/mo`);
check("big expense after retirement raises saving", post.valid && post.monthlySaving > plan.monthlySaving, `+${r(post.monthlySaving - plan.monthlySaving)}/mo`);
if (pre.valid)
  check("pre-retirement expense is paid from the balance", pre.totalBigExpenses > 0 && pre.corpusAtRetirement > 0, `paid ${r(pre.totalBigExpenses)}`);

// 5. More current savings → lower required saving; higher legacy → higher.
check("current savings reduce the required saving", ok(solvePlan({ ...base, currentSavings: 5000000 }, 2026)).monthlySaving < plan.monthlySaving);
check("bigger legacy raises the required saving", ok(solvePlan({ ...base, legacyAmount: 50000000 }, 2026)).monthlySaving > plan.monthlySaving);

// 6. Validation.
check("rejects retirement before current age", !solvePlan({ ...base, retirementAge: 25 }, 2026).valid);
check("rejects expense beyond life expectancy", !solvePlan({ ...base, bigExpenses: [{ id: "x", name: "Late", amount: 1, yearsFromNow: 60 }] }, 2026).valid);

// 7. Sheet shape: one row per plan year + the final partial year, balances length = endMonth + 1.
check(
  "year rows cover the whole plan",
  plan.years.length === 55 && plan.years.at(-1)!.balance === plan.balances.at(-1) && plan.years.at(-1)!.age === 84,
  `${plan.years.length} rows, last age ${plan.years.at(-1)!.age}`,
);
check("monthly balances length", plan.balances.length === plan.endMonth + 1, `${plan.balances.length}`);

console.log(
  `\nHeadline: save ₹${r(plan.monthlySaving).toLocaleString("en-IN")}/mo → ₹${(plan.corpusAtRetirement / 1e7).toFixed(2)} cr at 60; spend ₹${r(plan.monthlySpendAtRetirement).toLocaleString("en-IN")}/mo then; legacy ₹${(plan.legacyAtEnd / 1e7).toFixed(2)} cr.`,
);
console.log(failures ? `\n${failures} FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
