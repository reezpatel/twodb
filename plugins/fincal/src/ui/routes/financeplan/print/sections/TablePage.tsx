import { INK, short } from "../printTheme";
import { H2, Page, num, td, th } from "../primitives";
import type { PlanSuccess } from "../../../../lib/plan";

/** Year-by-year table, 2 columns of years side by side to fit the whole plan on one A4 page. */
export function TablePage({ r, date, num: page, total }: { r: PlanSuccess; date: string; num: number; total: number }) {
  const half = Math.ceil(r.years.length / 2);
  const cols = [r.years.slice(0, half), r.years.slice(half)];
  return (
    <Page num={page} total={total} title="Year by year" date={date}>
      <H2 note="Nominal rupees. Balance at year end; last row may be a partial year.">Year by year</H2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        {cols.map((ys, ci) => (
          <table key={ci} style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Age</th>
                <th style={th}>Year</th>
                <th style={{ ...th, textAlign: "right" }}>Saved in</th>
                <th style={{ ...th, textAlign: "right" }}>Spent</th>
                <th style={{ ...th, textAlign: "right" }}>Goals</th>
                <th style={{ ...th, textAlign: "right" }}>Balance</th>
                <th style={{ ...th, textAlign: "right" }}>Today ₹</th>
              </tr>
            </thead>
            <tbody>
              {ys.map((y, i) => {
                const isRetired = y.phase === "retired";
                const prev = r.years[r.years.indexOf(y) - 1];
                return (
                  <tr key={i} style={y.bigExpenses ? { background: "#fbf3f3" } : isRetired ? { color: INK.muted } : undefined}>
                    <td style={{ ...td, fontWeight: y.age % 10 === 0 ? 700 : 500 }}>{y.age}</td>
                    <td style={td}>{y.year}</td>
                    <td style={{ ...td, textAlign: "right" }}>{y.contributed ? short(y.contributed, 1) : "—"}</td>
                    <td style={{ ...td, textAlign: "right" }}>{y.withdrawn ? short(y.withdrawn, 1) : "—"}</td>
                    <td style={{ ...td, textAlign: "right", color: y.bigExpenses ? INK.danger : undefined }}>
                      {y.bigExpenses ? short(y.bigExpenses, 1) : "—"}
                    </td>
                    <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{short(y.balance, 2)}</td>
                    <td style={{ ...td, textAlign: "right", color: INK.muted }}>{short(y.realBalance, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
      <div style={{ display: "flex", gap: 14, fontSize: 8, color: INK.muted, marginTop: 6 }}>
        <span>
          <b style={{ color: INK.text }}>Saved in</b> = contributions that year
        </span>
        <span>
          <b style={{ color: INK.text }}>Spent</b> = living withdrawals
        </span>
        <span>
          <b style={{ color: INK.danger }}>Pink row</b> = a goal was paid that year
        </span>
        <span>
          <b style={{ color: INK.text }}>Today ₹</b> = balance deflated to today's money
        </span>
      </div>
    </Page>
  );
}

/** Full-precision reference table (exact rupees) for the saving years only — for reconciling against statements. */
export function DetailPage({ r, date, preReturn, num: page, total }: { r: PlanSuccess; date: string; preReturn: number; num: number; total: number }) {
  const saving = r.years.filter((y) => y.phase === "saving");
  const half = Math.ceil(saving.length / 2);
  const cols = [saving.slice(0, half), saving.slice(half)];
  return (
    <Page num={page} total={total} title="Saving years — exact amounts" date={date}>
      <H2 note={`Exact rupees for the saving years (ages ${saving[0]!.age}–${saving.at(-1)!.age})`}>Monthly saving and running totals</H2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        {cols.map((ys, ci) => (
          <table key={ci} style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Age</th>
                <th style={th}>Year</th>
                <th style={{ ...th, textAlign: "right" }}>Per month</th>
                <th style={{ ...th, textAlign: "right" }}>Saved in year</th>
                <th style={{ ...th, textAlign: "right" }}>Goals paid</th>
                <th style={{ ...th, textAlign: "right" }}>Balance</th>
              </tr>
            </thead>
            <tbody>
              {ys.map((y) => (
                <tr key={y.age}>
                  <td style={td}>{y.age}</td>
                  <td style={td}>{y.year}</td>
                  <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{num(y.monthlySaving)}</td>
                  <td style={{ ...td, textAlign: "right" }}>{num(y.contributed)}</td>
                  <td style={{ ...td, textAlign: "right", color: y.bigExpenses ? INK.danger : INK.muted }}>{y.bigExpenses ? num(y.bigExpenses) : "—"}</td>
                  <td style={{ ...td, textAlign: "right" }}>{num(y.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
      <p style={{ fontSize: 8.5, color: INK.muted, marginTop: 8 }}>
        Each month the balance first grows at {preReturn}% a year (compounded monthly), then the contribution is added; big expenses are paid when due. After
        retirement the same order applies to withdrawals at the post-retirement rate.
      </p>
    </Page>
  );
}
