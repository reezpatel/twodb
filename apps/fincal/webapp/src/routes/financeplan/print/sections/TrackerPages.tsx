import type { CSSProperties } from "react";
import { INK } from "../printTheme";
import { Page, num, td, th } from "../primitives";
import { contributionAt, type PlanSuccess } from "../../../../lib/plan";
import { MONTHS_SHORT } from "../printTheme";

export interface Step {
  from: number;
  to: number;
  monthly: number;
  total: number;
}

/** Saving schedule split into step periods (the monthly amount changes at each step). */
export function savingSteps(r: PlanSuccess, stepRate: number, stepYears: number): Step[] {
  const period = Math.max(1, Math.round(stepYears)) * 12;
  const steps: Step[] = [];
  for (let from = 0; from < r.retireMonth; from += period) {
    const to = Math.min(r.retireMonth, from + period);
    const monthly = contributionAt(r.monthlySaving, from, stepRate, stepYears);
    steps.push({ from, to, monthly, total: monthly * (to - from) });
  }
  return steps;
}

/** A3-ish wide table of the step schedule: when, monthly amount, yearly total, cumulative saved. */
export function ScheduleTable({ r, steps }: { r: PlanSuccess; steps: Step[] }) {
  const startAge = r.years[0]!.age,
    startYear = r.years[0]!.year;
  let cum = 0;
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead>
        <tr>
          <th style={th}>#</th>
          <th style={{ ...th, textAlign: "right" }}>From age</th>
          <th style={{ ...th, textAlign: "right" }}>To age</th>
          <th style={th}>Year</th>
          <th style={th}>Months</th>
          <th style={{ ...th, textAlign: "right" }}>Per month</th>
          <th style={{ ...th, textAlign: "right" }}>Step-up</th>
          <th style={{ ...th, textAlign: "right" }}>Total for step</th>
          <th style={{ ...th, textAlign: "right" }}>Cumulative saved</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((s, i) => {
          cum += s.total;
          const up = i === 0 ? null : s.monthly / steps[i - 1]!.monthly - 1;
          return (
            <tr key={i}>
              <td style={td}>{i + 1}</td>
              <td style={{ ...td, textAlign: "right" }}>{(startAge + s.from / 12).toFixed(s.from % 12 ? 1 : 0)}</td>
              <td style={{ ...td, textAlign: "right" }}>{(startAge + s.to / 12).toFixed(s.to % 12 ? 1 : 0)}</td>
              <td style={td}>{startYear + Math.floor(s.from / 12)}</td>
              <td style={td}>{s.to - s.from}</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{num(s.monthly)}</td>
              <td style={{ ...td, textAlign: "right", color: up ? INK.accent : INK.muted }}>{up === null ? "start" : `+${(up * 100).toFixed(0)}%`}</td>
              <td style={{ ...td, textAlign: "right" }}>{num(s.total)}</td>
              <td style={{ ...td, textAlign: "right", color: INK.muted }}>{num(cum)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface TrackerProps {
  r: PlanSuccess;
  steps: Step[];
  date: string;
  firstPage: number;
  total: number;
}

/** Monthly tick-off trackers: one card per step period, 12 rows per card with a checkbox per month and a running total. */
export function TrackerPages({ r, steps, date, firstPage, total }: TrackerProps) {
  const startAge = r.years[0]!.age,
    startYear = r.years[0]!.year;
  // Month index 0 = the month the plan was prepared.
  const month0 = new Date(date).getMonth();
  let cum = 0;
  const cards = steps.map((s, i) => {
    const before = cum;
    cum += s.total;
    return { ...s, i, before, after: cum };
  });
  // Four tracker cards per page (each card = one step, laid out in two columns of months).
  const perPage = 4;
  const pages: (typeof cards)[] = [];
  for (let i = 0; i < cards.length; i += perPage) pages.push(cards.slice(i, i + perPage));
  return (
    <>
      {pages.map((pg, pi) => (
        <Page key={pi} num={firstPage + pi} total={total} title="Monthly saving tracker" date={date}>
          <div style={{ fontSize: 8.5, color: INK.muted, marginBottom: 4 }}>
            Tick each month you set aside the amount. Print and keep it where you pay your bills.
          </div>
          {pg.map((c) => (
            <TrackerCard key={c.i} c={c} startAge={startAge} startYear={startYear} month0={month0} />
          ))}
        </Page>
      ))}
    </>
  );
}

const cell: CSSProperties = { ...td, fontSize: 8.2, padding: "2px 4px" };

function TrackerCard({
  c,
  startAge,
  startYear,
  month0,
}: {
  c: Step & { i: number; before: number; after: number };
  startAge: number;
  startYear: number;
  month0: number;
}) {
  const months = Array.from({ length: c.to - c.from }, (_, k) => c.from + k);
  // Columns of months: 1 column up to 12 months, 2 for 13–18, 3 for 19+ — keeps the card short enough for 4 per page.
  const cols = months.length <= 12 ? 1 : months.length <= 18 ? 2 : 3;
  const perCol = Math.ceil(months.length / cols);
  return (
    <div style={{ border: `1px solid ${INK.line}`, borderRadius: 4, padding: "7px 9px", marginTop: 7, breakInside: "avoid", pageBreakInside: "avoid" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", borderBottom: `1px solid ${INK.text}`, paddingBottom: 4 }}>
        <div>
          <span style={{ fontSize: 10.5, fontWeight: 700 }}>Step {c.i + 1}</span>
          <span style={{ fontSize: 9, color: INK.muted, marginLeft: 8 }}>
            age {(startAge + c.from / 12).toFixed(c.from % 12 ? 1 : 0)} – {(startAge + c.to / 12).toFixed(c.to % 12 ? 1 : 0)} ·{" "}
            {startYear + Math.floor(c.from / 12)}
            {startYear + Math.floor((c.to - 1) / 12) !== startYear + Math.floor(c.from / 12) ? " – " + (startYear + Math.floor((c.to - 1) / 12)) : ""}
          </span>
        </div>
        <div style={{ fontSize: 11.5, fontWeight: 800, color: INK.text }}>
          ₹{num(c.monthly)}
          <span style={{ fontSize: 8, fontWeight: 500, color: INK.muted }}> / month</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: "0 14px" }}>
        {Array.from({ length: cols }, (_, col) => (
          <table key={col} style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...th, width: 22, padding: "3px 3px" }}>✓</th>
                <th style={{ ...th, padding: "3px 4px" }}>Month</th>
                <th style={{ ...th, padding: "3px 4px", textAlign: "right" }}>Target</th>
                <th style={{ ...th, padding: "3px 4px", textAlign: "right" }}>Actual</th>
                <th style={{ ...th, padding: "3px 4px", textAlign: "right" }}>Cumulative</th>
              </tr>
            </thead>
            <tbody>
              {months.slice(col * perCol, (col + 1) * perCol).map((m) => {
                const mi = (month0 + m) % 12,
                  yr = startYear + Math.floor((month0 + m) / 12);
                return (
                  <tr key={m}>
                    <td style={cell}>
                      <span style={{ display: "inline-block", width: 9, height: 9, border: `1.2px solid ${INK.text}`, borderRadius: 2 }} />
                    </td>
                    <td style={{ ...cell, whiteSpace: "nowrap" }}>
                      {MONTHS_SHORT[mi]} {yr}
                    </td>
                    <td style={{ ...cell, textAlign: "right", fontWeight: 600 }}>{num(c.monthly)}</td>
                    <td style={{ ...cell, textAlign: "right" }}>
                      <span style={{ display: "inline-block", width: 30, borderBottom: `1px dotted ${INK.muted}`, height: 8 }} />
                    </td>
                    <td style={{ ...cell, textAlign: "right", color: INK.muted }}>{num(c.before + (m - c.from + 1) * c.monthly)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 8.5 }}>
        <span style={{ color: INK.muted }}>
          Step total <b style={{ color: INK.text }}>₹{num(c.total)}</b> · Corpus to reach by end of this step
        </span>
        <span style={{ fontWeight: 700 }}>₹{num(c.after)}</span>
      </div>
    </div>
  );
}
