/**
 * Finance-planning engine (pure; backs the page, the sheet and the CSV export).
 *
 * Model
 * ─────
 * Time is monthly, starting today (month 0) and ending at the life-expectancy birthday (month N).
 *
 * Phase 1 — accumulation (month 0 … retirement): every month the balance earns `preReturn`
 *   and receives a contribution. Contributions step up by `stepRate`% every `stepYears` years,
 *   counted from today. Planned big expenses that fall before retirement are paid out of the balance.
 *
 * Phase 2 — retirement (retirement … life expectancy): NO contributions; every month the balance
 *   earns `postReturn`, pays the inflation-indexed living cost, and pays any big expense due.
 *   The living cost starts at `postMonthlySpend` (today's money) inflated to the retirement month
 *   and keeps rising with inflation month by month.
 *
 * Order within a month: (1) growth on the existing balance, (2) big expense due, (3) contribution or
 *   living withdrawal. This is a month-end (ordinary annuity) convention — the first contribution earns
 *   nothing in its own month — and matches the Retirement planner (lib/retirement.ts accumulate()).
 *
 * Target: the balance at the life-expectancy month must equal the legacy amount (today's money,
 *   inflated to the end). The engine solves for the base monthly contribution `m` so that
 *   endBalance(m) = legacyTarget. Every other cash flow is fixed, so the end balance is affine in m:
 *   end(m) = base + m · perUnit  →  m* = (target - base) / perUnit.
 */

export interface BigExpense {
  id: string;
  name: string;
  /** Amount in today's money; inflated to the year it is paid. */
  amount: number;
  /** Years from now when it is paid (0 = now). Allowed before or after retirement. */
  yearsFromNow: number;
}

export interface PlanInput {
  currentAge: number;
  retirementAge: number;
  lifeExpectancy: number;
  /** Monthly spending after retirement, in today's money. */
  postMonthlySpend: number;
  /** Already-saved amount the plan starts with. */
  currentSavings: number;
  /** % p.a. */
  inflation: number;
  /** Contribution increase (%) applied every `stepYears` years, counted from today. */
  stepRate: number;
  stepYears: number;
  /** Amount to leave behind at life expectancy, in today's money. */
  legacyAmount: number;
  /** Growth of the saved corpus, % p.a. before retirement. */
  preReturn: number;
  /** Growth of the saved corpus, % p.a. after retirement (usually lower/safer). */
  postReturn: number;
  bigExpenses: BigExpense[];
}

export interface YearRow {
  /** Age at the start of the plan year. */
  age: number;
  /** Calendar year of the start of the plan year. */
  year: number;
  phase: "saving" | "retired";
  /** Contribution in effect during this plan year. */
  monthlySaving: number;
  /** Total contributed during this plan year. */
  contributed: number;
  /** Total withdrawn for living costs during this plan year. */
  withdrawn: number;
  /** Big expenses paid during this plan year (nominal). */
  bigExpenses: number;
  /** Nominal balance at the end of this plan year. */
  balance: number;
  /** `balance` in today's money. */
  realBalance: number;
}

/** A milestone on the timeline (retirement or a big expense), in nominal terms when it happens. */
export interface EventRow {
  kind: "retire" | "expense";
  monthIndex: number;
  age: number;
  year: number;
  name: string;
  amount: number;
}

export interface PlanResult {
  valid: false;
  error: string;
}

export interface PlanSuccess {
  valid: true;
  /** Base monthly contribution (month 0) that makes the plan close exactly. */
  monthlySaving: number;
  /** Contribution in the last month before retirement (after all step-ups). */
  finalMonthlySaving: number;
  /** Balance at the retirement month, before any withdrawal (nominal). */
  corpusAtRetirement: number;
  /** `corpusAtRetirement` in today's money. */
  realCorpusAtRetirement: number;
  /** Monthly living cost in the first retirement month (nominal). */
  monthlySpendAtRetirement: number;
  /** Legacy amount in nominal terms at the life-expectancy month. */
  legacyAtEnd: number;
  /** Split of the retirement corpus (nominal, at retirement): what funds spending vs. what is left as legacy. */
  corpusForSpending: number;
  corpusForLegacy: number;
  /** Nominal totals across the whole plan. */
  totalContributed: number;
  totalWithdrawn: number;
  totalBigExpenses: number;
  yearsToRetire: number;
  yearsInRetirement: number;
  /** Month index (0 = this month) at which withdrawals start. */
  retireMonth: number;
  /** Month index of the life-expectancy month. */
  endMonth: number;
  /** Yearly rows — the "sheet". */
  years: YearRow[];
  events: EventRow[];
  /** Monthly balance series, length endMonth + 1 (index 0 = today, before any contribution). */
  balances: number[];
}

export type PlanOutcome = PlanSuccess | PlanResult;

const monthlyRate = (annualPct: number): number => Math.pow(1 + annualPct / 100, 1 / 12) - 1;

/** Contribution in plan-month `m` under a step-up schedule: base × (1 + s)^floor(m / (stepYears·12)). */
export function contributionAt(base: number, m: number, stepRate: number, stepYears: number): number {
  const period = Math.max(1, Math.round(stepYears)) * 12;
  return base * Math.pow(1 + stepRate / 100, Math.floor(m / period));
}

export function validatePlan(p: PlanInput): string | null {
  if (!(p.retirementAge > p.currentAge)) return "Retirement age must be above current age.";
  if (!(p.lifeExpectancy > p.retirementAge)) return "Life expectancy must be above retirement age.";
  if (p.postMonthlySpend < 0 || p.currentSavings < 0 || p.legacyAmount < 0) return "Amounts can't be negative.";
  if (!(p.stepYears >= 1)) return "Step every must be at least 1 year.";
  const span = p.lifeExpectancy - p.currentAge;
  for (const e of p.bigExpenses) {
    if (e.amount < 0) return `“${e.name}”: amount can't be negative.`;
    if (e.yearsFromNow < 0 || e.yearsFromNow > span) return `“${e.name}” must fall between now and life expectancy.`;
  }
  return null;
}

interface Sim {
  end: number;
  corpusAtRetirement: number;
  years: YearRow[];
  events: EventRow[];
  balances: number[];
  totalContributed: number;
  totalWithdrawn: number;
  totalBigExpenses: number;
}

/**
 * Runs the whole plan with a fixed base contribution. Pure; numbers are raw (unrounded).
 * Monthly order: growth → big expense due → contribution (saving) or living withdrawal (retired).
 */
export function simulatePlan(p: PlanInput, base: number, startYear: number = new Date().getFullYear()): Sim {
  const n = Math.round((p.lifeExpectancy - p.currentAge) * 12);
  const retireM = Math.round((p.retirementAge - p.currentAge) * 12);
  const rPre = monthlyRate(p.preReturn),
    rPost = monthlyRate(p.postReturn),
    rInfl = monthlyRate(p.inflation);
  const inflateTo = (amount: number, months: number) => amount * Math.pow(1 + rInfl, months);
  const spend0 = inflateTo(p.postMonthlySpend, retireM);

  // Big expenses by month index, nominal at the time of payment.
  const expenseAt = new Map<number, number>();
  for (const e of p.bigExpenses) {
    const m = Math.round(e.yearsFromNow * 12);
    expenseAt.set(m, (expenseAt.get(m) ?? 0) + inflateTo(e.amount, m));
  }

  const years: YearRow[] = [];
  const events: EventRow[] = [];
  const balances: number[] = [p.currentSavings];
  let totalContributed = 0,
    totalWithdrawn = 0,
    totalBigExpenses = 0;
  let bal = p.currentSavings,
    corpusAtRetirement = 0;
  let cur: YearRow | null = null;

  for (let m = 0; m <= n; m++) {
    // Plan-year boundary: close the previous row, open a new one.
    if (m % 12 === 0) {
      if (cur) years.push({ ...cur, balance: bal });
      cur = {
        age: p.currentAge + m / 12,
        year: startYear + m / 12,
        phase: m >= retireM ? "retired" : "saving",
        monthlySaving: m < retireM ? contributionAt(base, m, p.stepRate, p.stepYears) : 0,
        contributed: 0,
        withdrawn: 0,
        bigExpenses: 0,
        balance: 0,
        realBalance: 0,
      };
    }
    if (m === retireM) {
      corpusAtRetirement = bal;
      events.push({ kind: "retire", monthIndex: m, age: p.retirementAge, year: startYear + Math.floor(m / 12), name: "Retirement", amount: bal });
    }
    // life-expectancy month: nothing more happens; the balance is the legacy. A row opened here is the (empty) final partial year.
    if (m === n) break;

    // 1. growth
    bal *= 1 + (m < retireM ? rPre : rPost);
    // 2. big expense due this month
    const big = expenseAt.get(m) ?? 0;
    if (big > 0) {
      bal -= big;
      totalBigExpenses += big;
      if (cur) cur.bigExpenses += big;
      for (const e of p.bigExpenses) {
        if (Math.round(e.yearsFromNow * 12) === m)
          events.push({
            kind: "expense",
            monthIndex: m,
            age: p.currentAge + m / 12,
            year: startYear + Math.floor(m / 12),
            name: e.name,
            amount: inflateTo(e.amount, m),
          });
      }
    }
    // 3. contribution or living withdrawal
    if (m < retireM) {
      const c = contributionAt(base, m, p.stepRate, p.stepYears);
      bal += c;
      totalContributed += c;
      if (cur) cur.contributed += c;
    } else {
      const w = spend0 * Math.pow(1 + rInfl, m - retireM);
      bal -= w;
      totalWithdrawn += w;
      if (cur) cur.withdrawn += w;
    }
    balances.push(bal);
  }
  if (cur) years.push({ ...cur, balance: bal });
  // Exact life-expectancy birthday: the row opened at month n has no activity — drop it.
  if (n % 12 === 0 && years.length && years.at(-1)!.age === p.currentAge + n / 12 && years.at(-1)!.withdrawn === 0 && years.at(-1)!.contributed === 0)
    years.pop();
  for (const y of years) y.realBalance = y.balance / Math.pow(1 + rInfl, (y.age - p.currentAge) * 12);
  return { end: bal, corpusAtRetirement, years, events, balances, totalContributed, totalWithdrawn, totalBigExpenses };
}

/**
 * Solves for the base monthly contribution so the balance at life expectancy equals the legacy target.
 * Linearity: end(base) = end(0) + base · (end(1) − end(0)), so one extra simulation pins it exactly.
 */
export function solvePlan(p: PlanInput, startYear: number = new Date().getFullYear()): PlanOutcome {
  const error = validatePlan(p);
  if (error) return { valid: false, error };

  const zero = simulatePlan(p, 0, startYear);
  const unit = simulatePlan(p, 1, startYear);
  const perUnit = unit.end - zero.end;
  const rInfl = monthlyRate(p.inflation);
  const n = Math.round((p.lifeExpectancy - p.currentAge) * 12);
  const retireM = Math.round((p.retirementAge - p.currentAge) * 12);
  const legacyAtEnd = p.legacyAmount * Math.pow(1 + rInfl, n);

  // If current savings alone already exceed the target there is nothing to solve; clamp at 0.
  const monthlySaving = perUnit > 0 ? Math.max(0, (legacyAtEnd - zero.end) / perUnit) : 0;
  const run = monthlySaving === 0 ? zero : simulatePlan(p, monthlySaving, startYear);

  return {
    valid: true,
    monthlySaving,
    finalMonthlySaving: retireM > 0 ? contributionAt(monthlySaving, retireM - 1, p.stepRate, p.stepYears) : 0,
    corpusAtRetirement: run.corpusAtRetirement,
    realCorpusAtRetirement: run.corpusAtRetirement / Math.pow(1 + rInfl, retireM),
    monthlySpendAtRetirement: inflate(p.postMonthlySpend, retireM, p.inflation),
    legacyAtEnd,
    corpusForSpending: Math.max(0, run.corpusAtRetirement - presentValueOfLegacy(p, legacyAtEnd)),
    corpusForLegacy: presentValueOfLegacy(p, legacyAtEnd),
    totalContributed: run.totalContributed,
    totalWithdrawn: run.totalWithdrawn,
    totalBigExpenses: run.totalBigExpenses,
    yearsToRetire: retireM / 12,
    yearsInRetirement: (n - retireM) / 12,
    retireMonth: retireM,
    endMonth: n,
    years: run.years,
    events: run.events.sort((a, b) => a.monthIndex - b.monthIndex || (a.kind === "retire" ? -1 : 1)),
    balances: run.balances,
  };
}

export function inflate(amount: number, months: number, inflationPct: number): number {
  return amount * Math.pow(1 + monthlyRate(inflationPct), months);
}

/** Today's-money → retirement-money value, at retirement, of an amount that must exist at life expectancy. */
function presentValueOfLegacy(p: PlanInput, legacyAtEnd: number): number {
  const months = (p.lifeExpectancy - p.retirementAge) * 12;
  return legacyAtEnd / Math.pow(1 + monthlyRate(p.postReturn), months);
}
