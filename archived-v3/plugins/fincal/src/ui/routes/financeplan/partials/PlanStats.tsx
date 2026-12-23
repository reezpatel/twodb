import { StatCard } from "@twodb/blocks";
import { useSpace } from "../../../lib/space";
import type { PlanSuccess } from "../../../lib/plan";

/** CSV of the year-by-year sheet (nominal + real columns). Triggers a download. */
export function downloadSheetCsv(r: PlanSuccess, currency: string) {
  const head = ["Age", "Year", "Phase", "Monthly saving", "Contributed", "Withdrawn", "Big expenses", "Balance", "Balance (today's money)"];
  const rows = r.years.map((y) =>
    [y.age, y.year, y.phase, y.monthlySaving, y.contributed, y.withdrawn, y.bigExpenses, y.balance, y.realBalance].map((v) =>
      typeof v === "number" ? v.toFixed(2) : v,
    ),
  );
  const csv = [head, ...rows].map((row) => row.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `finance-plan-${currency}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function PlanStats({ r, inflation }: { r: PlanSuccess; inflation: number }) {
  const { money, compact } = useSpace();
  const real = (n: number, years: number) => n / Math.pow(1 + inflation / 100, years);
  const startAge = r.years[0]!.age;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard label="Save every month from today" value={money(r.monthlySaving)} tone="good" sub={`rising to ${money(r.finalMonthlySaving)}/mo by retirement`} />
      <StatCard
        label="Corpus at retirement"
        value={compact(r.corpusAtRetirement)}
        sub={`${compact(r.realCorpusAtRetirement)} in today's money · age ${startAge + r.yearsToRetire}`}
      />
      <StatCard
        label="Monthly spend then"
        value={money(r.monthlySpendAtRetirement)}
        sub={`${money(real(r.monthlySpendAtRetirement, r.yearsToRetire))} in today's money`}
      />
      <StatCard label="Left behind" value={compact(r.legacyAtEnd)} sub={`${compact(real(r.legacyAtEnd, r.endMonth / 12))} in today's money`} />
    </div>
  );
}
