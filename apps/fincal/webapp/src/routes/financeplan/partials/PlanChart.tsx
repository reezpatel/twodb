import { useSpace } from "../../../lib/space";
import type { PlanSuccess } from "../../../lib/plan";
import { Section } from "../../../components/Ui";
import { LineChart } from "../../../components/Charts";

/** Corpus over the whole plan: solid while saving, dashed once retired. */
export function PlanChart({ r }: { r: PlanSuccess }) {
  const { compact } = useSpace();
  const labels = r.years.map((y) => String(y.age));
  const dashedFrom = r.years.findIndex((y) => y.phase === "retired");
  const endAge = r.years[0]!.age + r.endMonth / 12;
  const big = r.events.filter((e) => e.kind === "expense");
  return (
    <Section title="Corpus by age" className="lg:col-span-2">
      <LineChart
        area
        fmt={compact}
        labels={labels}
        series={[
          { name: "Balance", color: "#6366f1", values: r.years.map((y) => Math.round(y.balance)), dashedFrom: dashedFrom > 0 ? dashedFrom : undefined },
          { name: "Today's money", color: "#9ca3af", values: r.years.map((y) => Math.round(y.realBalance)) },
        ]}
      />
      <p className="mt-2 text-xs text-ink-muted">
        Saving until age {r.years[0]!.age + r.retireMonth / 12} (dashed after), then withdrawals only. The balance lands on the legacy amount at age {endAge}.
        {big.length ? ` Big expenses: ${big.map((e) => `${e.name} at ${e.age}`).join(", ")}.` : ""}
      </p>
    </Section>
  );
}
