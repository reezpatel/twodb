import { Download } from "lucide-react";
import { Button } from "@twodb/blocks";
import { useSpace } from "../../../lib/space";
import type { PlanSuccess } from "../../../lib/plan";
import { Section } from "../../../components/Ui";
import { downloadSheetCsv } from "./PlanStats";

/** Year-by-year sheet. Rows are ages; the last one may be a partial year. */
export function PlanSheet({ r, currency }: { r: PlanSuccess; currency: string }) {
  const { money, compact } = useSpace();
  const cell = "px-2 py-1.5 tabular-nums";
  return (
    <Section
      title="Year by year"
      actions={
        <Button size="sm" variant="ghost" onClick={() => downloadSheetCsv(r, currency)}>
          <Download />
          CSV
        </Button>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-b border-outline bg-paper-grid text-xs text-ink-muted">
            <tr>
              {["Age", "Year", "Phase", "Monthly saving", "Contributed", "Withdrawn", "Big expenses", "Balance", "Today's money"].map((h) => (
                <th key={h} className="px-2 py-1.5 text-left font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-outline">
            {r.years.map((y, i) => (
              <tr key={i} className={y.phase === "retired" ? "text-ink-muted" : ""}>
                <td className={cell}>{y.age}</td>
                <td className={cell}>{y.year}</td>
                <td className={cell}>{y.phase === "retired" ? "Retired" : "Saving"}</td>
                <td className={cell}>{y.monthlySaving ? money(y.monthlySaving) : "—"}</td>
                <td className={cell}>{y.contributed ? compact(y.contributed) : "—"}</td>
                <td className={cell}>{y.withdrawn ? compact(y.withdrawn) : "—"}</td>
                <td className={cell}>{y.bigExpenses ? <span className="text-destructive">−{compact(y.bigExpenses)}</span> : "—"}</td>
                <td className={`${cell} font-medium`}>{compact(y.balance)}</td>
                <td className={cell}>{compact(y.realBalance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-muted">
        Contributed / withdrawn / big expenses are totals for the plan year; balance is at year end. “Today's money” deflates by the plan's inflation.
      </p>
    </Section>
  );
}
