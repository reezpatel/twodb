import { useMemo } from "react";
import type { CSSProperties } from "react";
import type { PlanInput, PlanSuccess } from "../../../lib/plan";
import { MONTHS_SHORT } from "./printTheme";
import { SummaryPage } from "./sections/SummaryPage";
import { GoalsPage } from "./sections/GoalsPage";
import { DetailPage, TablePage } from "./sections/TablePage";
import { ScheduleTable, TrackerPages, savingSteps } from "./sections/TrackerPages";
import { H2, Page } from "./primitives";

interface Props {
  r: PlanSuccess;
  input: PlanInput;
  spaceName: string;
  /** ISO yyyy-mm-dd the plan was prepared. */ date: string;
}

const PREPARED = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS_SHORT[(m || 1) - 1]} ${y}`;
};

/**
 * The printed plan. Hidden on screen; only rendered in the browser's print dialog (Save as PDF…).
 * Page order: 1 summary · 2 goals & money flow · 3 saving schedule · 4… monthly trackers · last year-by-year.
 */
export function PlanPrint({ r, input, spaceName, date }: Props) {
  const steps = useMemo(() => savingSteps(r, input.stepRate, input.stepYears), [r, input.stepRate, input.stepYears]);
  const trackerPages = Math.ceil(steps.length / 4);
  const total = 3 + trackerPages + 2;

  return (
    <div id="fp-print-root" style={{ display: "none" }} aria-hidden>
      <SummaryPage r={r} input={input} date={PREPARED(date)} spaceName={spaceName} num={1} total={total} />
      <GoalsPage r={r} input={input} date={PREPARED(date)} num={2} total={total} />
      <Page num={3} total={total} title="Saving schedule" date={PREPARED(date)}>
        <H2 note={`${steps.length} steps · each step raises the monthly amount by ${input.stepRate}%`}>How the monthly saving grows</H2>
        <ScheduleTable r={r} steps={steps} />
        <H2 note="Total you will have put in">Saving milestones</H2>
        <Milestones r={r} steps={steps} />
      </Page>
      <TrackerPages r={r} steps={steps} date={PREPARED(date)} firstPage={4} total={total} />
      <TablePage r={r} date={PREPARED(date)} num={total - 1} total={total} />
      <DetailPage r={r} date={PREPARED(date)} preReturn={input.preReturn} num={total} total={total} />
    </div>
  );
}

const PCTS = [10, 25, 50, 75, 100];

/** Ages at which cumulative contributions cross round milestones — shows how much of the total is already in by each point. */
function Milestones({ r, steps }: { r: PlanSuccess; steps: { from: number; total: number }[] }) {
  const startAge = r.years[0]!.age;
  const marks = PCTS.map((p) => (r.totalContributed * p) / 100);
  let cum = 0,
    si = 0;
  const rows = marks.map((mark) => {
    while (si < steps.length - 1 && cum + steps[si]!.total < mark) {
      cum += steps[si]!.total;
      si++;
    }
    const from = steps[si]!.from;
    return { amount: mark, age: startAge + from / 12, yearsIn: from / 12 };
  });
  const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 8 }}>
      {rows.map((x, i) => (
        <div key={i} style={{ border: "1px solid #cfc8b8", borderRadius: 4, padding: "8px 10px", textAlign: "center" }}>
          <div style={{ fontSize: 7.5, textTransform: "uppercase", letterSpacing: 0.5, color: "#5f5b54" }}>{PCTS[i]}% of contributions</div>
          <div style={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>₹{fmt(x.amount)}</div>
          <div style={{ fontSize: 8, color: "#5f5b54", marginTop: 2 }}>
            by age {x.age.toFixed(x.age % 1 ? 1 : 0)} · {x.yearsIn.toFixed(0)} yrs in
          </div>
        </div>
      ))}
    </div>
  );
}
