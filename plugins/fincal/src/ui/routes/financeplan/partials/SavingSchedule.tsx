import { SectionCard } from "@twodb/blocks";
import { useSpace } from "../../../lib/space";
import { contributionAt, type PlanSuccess } from "../../../lib/plan";

/** The monthly saving schedule: one row per step period (age, year, monthly amount, yearly total). */
export function SavingSchedule({ r, stepRate, stepYears }: { r: PlanSuccess; stepRate: number; stepYears: number }) {
  const { money, compact } = useSpace();
  const startAge = r.years[0]!.age,
    startYear = r.years[0]!.year;
  const period = Math.max(1, Math.round(stepYears)) * 12;
  const rows: { from: number; to: number; monthly: number; total: number }[] = [];
  for (let from = 0; from < r.retireMonth; from += period) {
    const to = Math.min(r.retireMonth, from + period);
    const monthly = contributionAt(r.monthlySaving, from, stepRate, stepYears);
    rows.push({ from, to, monthly, total: monthly * (to - from) });
  }
  return (
    <SectionCard title="Monthly saving schedule">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[360px] text-sm">
          <thead className="border-b border-outline bg-paper-grid text-xs text-ink-muted">
            <tr>
              {["Age", "Year", "Per month", "Yearly total"].map((h) => (
                <th key={h} className="px-2 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-outline">
            {rows.map((x, i) => (
              <tr key={i} className={i === 0 ? "font-medium text-ink" : ""}>
                <td className="px-2 py-1.5 tabular-nums">
                  {startAge + x.from / 12}
                  {x.to - x.from >= 12 ? "" : `–${startAge + x.to / 12}`}
                </td>
                <td className="px-2 py-1.5 tabular-nums">{startYear + x.from / 12}</td>
                <td className="px-2 py-1.5 tabular-nums">{money(x.monthly)}</td>
                <td className="px-2 py-1.5 tabular-nums">{compact(x.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-muted">
        Saves {compact(r.totalContributed)} in total over {r.yearsToRetire} years.
      </p>
    </SectionCard>
  );
}
