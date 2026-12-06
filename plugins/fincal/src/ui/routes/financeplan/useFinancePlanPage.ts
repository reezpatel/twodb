import { useEffect, useMemo, useState } from "react";
import { useSpace } from "../../lib/space";
import { useApiMutation, useFinancePlan } from "../../lib/queries";
import { put } from "../../lib/api";
import { solvePlan, type BigExpense, type PlanInput, type PlanOutcome } from "../../lib/plan";
import type { FinancePlan } from "../../lib/types";
import { todayYear } from "../../lib/format";

/** Numeric scalar inputs of the plan (big expenses are handled separately). */
export const PLAN_FIELDS: { key: NumericKey; label: string; suffix?: string; step?: number; hint?: string }[] = [
  { key: "currentAge", label: "Current age", suffix: "yrs" },
  { key: "retirementAge", label: "Retirement age", suffix: "yrs" },
  { key: "lifeExpectancy", label: "Life expectancy", suffix: "yrs" },
  { key: "postMonthlySpend", label: "Monthly spend after retirement", hint: "In today's money" },
  { key: "currentSavings", label: "Already saved" },
  { key: "inflation", label: "Inflation", suffix: "%", step: 0.1 },
  { key: "stepRate", label: "Saving step-up", suffix: "%", step: 0.5, hint: "Every step-in years, your monthly saving rises by this" },
  { key: "stepYears", label: "Step every", suffix: "years" },
  { key: "legacyAmount", label: "Leave behind", hint: "In today's money — what should remain at life expectancy" },
  { key: "preReturn", label: "Growth before retirement", suffix: "% p.a.", step: 0.1 },
  { key: "postReturn", label: "Growth after retirement", suffix: "% p.a.", step: 0.1 },
];
export type NumericKey = Exclude<keyof FinancePlan, "bigExpenses">;

export const PLAN_DEFAULTS: FinancePlan = {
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

export interface ExpenseDraft {
  id: string;
  name: string;
  amount: string;
  yearsFromNow: string;
}

const fromPlan = (p: FinancePlan): ExpenseDraft[] =>
  p.bigExpenses.map((e) => ({ id: e.id, name: e.name, amount: String(e.amount), yearsFromNow: String(e.yearsFromNow) }));

/** Holding hook for FinancePlanPage: form state, big-expense list, solve, persistence. */
export function useFinancePlanPage() {
  const { spaceId } = useSpace();
  const saved = useFinancePlan(spaceId);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [expenses, setExpenses] = useState<ExpenseDraft[] | null>(null);
  const [showReal, setShowReal] = useState(false);

  useEffect(() => {
    if (saved.data && !form) {
      setForm(Object.fromEntries(PLAN_FIELDS.map((f) => [f.key, String((saved.data!.plan as any)[f.key])])));
      setExpenses(fromPlan(saved.data!.plan));
    }
  }, [saved.data, form]);

  const numeric = useMemo(() => {
    if (!form) return null;
    const out = {} as Record<NumericKey, number>;
    for (const f of PLAN_FIELDS) out[f.key] = Number(form[f.key]);
    return out;
  }, [form]);
  // An expense row counts only once both numbers are filled in; blank rows keep the plan invalid.
  const parsedExpenses = useMemo<BigExpense[] | null>(
    () =>
      expenses ? expenses.map((e) => ({ id: e.id, name: e.name.trim() || "Expense", amount: Number(e.amount), yearsFromNow: Number(e.yearsFromNow) })) : null,
    [expenses],
  );
  const inputsValid =
    !!numeric &&
    !!parsedExpenses &&
    Object.values(numeric).every((v) => Number.isFinite(v)) &&
    expenses!.every((e) => e.amount.trim() !== "" && e.yearsFromNow.trim() !== "") &&
    parsedExpenses.every((e) => Number.isFinite(e.amount) && Number.isFinite(e.yearsFromNow));
  /** Why the plan can't be computed yet: incomplete fields vs. a rule violation (from the engine). */
  const incomplete =
    !!expenses &&
    (PLAN_FIELDS.some((f) => !form?.[f.key] || !Number.isFinite(Number(form[f.key]))) ||
      expenses.some((e) => e.amount.trim() === "" || e.yearsFromNow.trim() === ""));

  /** The engine input assembled from the form (null while any field is incomplete). */
  const input = useMemo<PlanInput | null>(
    () => (numeric && parsedExpenses && inputsValid ? { ...numeric, bigExpenses: parsedExpenses } : null),
    [numeric, parsedExpenses, inputsValid],
  );
  const result = useMemo<PlanOutcome | null>(() => {
    if (!input) return null;
    try {
      return solvePlan(input, todayYear());
    } catch {
      return null;
    }
  }, [input]);

  const dirty =
    !!saved.data &&
    !!form &&
    !!expenses &&
    (PLAN_FIELDS.some((f) => String((saved.data!.plan as any)[f.key]) !== form[f.key]) ||
      JSON.stringify(fromPlan(saved.data!.plan).map((e) => [e.name, Number(e.amount), Number(e.yearsFromNow)])) !==
        JSON.stringify(expenses.map((e) => [e.name, Number(e.amount), Number(e.yearsFromNow)])));

  const save = useApiMutation(() => put("/finance-plan", { spaceId, ...numeric, bigExpenses: parsedExpenses }));

  return {
    loading: saved.isLoading || !form || !expenses,
    plan: saved.data?.plan ?? null,
    form: form ?? {},
    setField: (k: NumericKey, v: string) => setForm((f) => ({ ...(f ?? {}), [k]: v })),
    expenses: expenses ?? [],
    setExpenses: (updater: (prev: ExpenseDraft[]) => ExpenseDraft[]) => setExpenses((prev) => updater(prev ?? [])),
    addExpense: () => setExpenses((prev) => [...(prev ?? []), { id: crypto.randomUUID(), name: "", amount: "", yearsFromNow: "" }]),
    removeExpense: (id: string) => setExpenses((prev) => (prev ?? []).filter((e) => e.id !== id)),
    updateExpense: (id: string, patch: Partial<ExpenseDraft>) => setExpenses((prev) => (prev ?? []).map((e) => (e.id === id ? { ...e, ...patch } : e))),
    result,
    input,
    inputsValid,
    incomplete,
    dirty,
    save,
    reset: () => {
      setForm(null);
      setExpenses(null);
    },
    showReal,
    setShowReal,
  };
}
