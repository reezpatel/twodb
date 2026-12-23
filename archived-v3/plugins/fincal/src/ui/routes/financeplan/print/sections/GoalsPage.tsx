import { INK, short } from "../printTheme";
import { Box, H2, Page, num, td, th } from "../primitives";
import { PrintBars, PrintHBars } from "../charts/PrintBars";
import { PrintDonut } from "../charts/PrintDonut";
import type { PlanInput, PlanSuccess } from "../../../../lib/plan";

/** Page 2: where the corpus goes, the goals (big expenses) timeline, and yearly money in / out. */
export function GoalsPage({ r, input, date, num: page, total }: { r: PlanSuccess; input: PlanInput; date: string; num: number; total: number }) {
  const startAge = r.years[0]!.age,
    startYear = r.years[0]!.year;
  const retireAge = startAge + r.yearsToRetire;
  // Goals sorted by when they happen; same-month expenses merged so the table matches the chart.
  const byMonth = new Map<number, { name: string; today: number; at: number }>();
  for (const e of input.bigExpenses) {
    const m = Math.round(e.yearsFromNow * 12);
    const at = r.events.find((ev) => ev.kind === "expense" && ev.monthIndex === m && ev.name === e.name)?.amount ?? e.amount;
    const cur = byMonth.get(m);
    byMonth.set(m, cur ? { name: `${cur.name} + ${e.name}`, today: cur.today + e.amount, at: cur.at + at } : { name: e.name, today: e.amount, at });
  }
  const goals = [...byMonth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([m, g]) => ({
      m,
      age: startAge + m / 12,
      year: startYear + Math.floor(m / 12),
      ...g,
      phase: startAge + m / 12 < retireAge ? "Before retirement" : "In retirement",
    }));
  const totalToday = goals.reduce((s, g) => s + g.today, 0),
    totalAt = goals.reduce((s, g) => s + g.at, 0);

  return (
    <Page num={page} total={total} title="Goals & money flow" date={date}>
      <H2>Where the retirement corpus goes</H2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Box>
          <PrintDonut
            centerTitle="Corpus at retirement"
            centerValue={short(r.corpusAtRetirement)}
            slices={[
              { name: "Funds your spending", value: r.corpusForSpending, color: INK.primaryDark },
              { name: "Left as legacy", value: r.corpusForLegacy, color: INK.accent },
            ]}
          />
          <p style={{ fontSize: 8.5, color: INK.muted, margin: "8px 0 0", lineHeight: 1.5 }}>
            Of the corpus at {retireAge}, <b style={{ color: INK.text }}>{Math.round((r.corpusForLegacy / Math.max(1, r.corpusAtRetirement)) * 100)}%</b> is set
            aside only to leave behind. Your current savings cover {Math.round((input.currentSavings / Math.max(1, r.corpusAtRetirement)) * 100)}% of the
            target; the rest comes from {num(r.totalContributed)} of monthly saving.
          </p>
        </Box>
        <Box>
          <div style={{ fontSize: 8, textTransform: "uppercase", letterSpacing: 0.5, color: INK.muted, marginBottom: 4 }}>Lifetime totals (nominal)</div>
          <PrintHBars
            valueFormat={(v) => `₹${short(v)}`}
            rows={[
              { label: "You contribute", value: r.totalContributed, color: INK.primaryDark, sub: `${r.yearsToRetire} years of saving` },
              { label: "You withdraw for living", value: r.totalWithdrawn, color: INK.primary, sub: `${r.yearsInRetirement} years` },
              {
                label: "Planned big expenses",
                value: r.totalBigExpenses,
                color: INK.danger,
                sub: `${goals.length} goals · ₹${short(totalToday)} today's money`,
              },
              { label: "Left behind", value: r.legacyAtEnd, color: INK.accent, sub: `at age ${startAge + r.endMonth / 12}` },
            ]}
          />
        </Box>
      </div>

      <H2 note="Sorted by when they happen">Goals — planned big expenses</H2>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={th}>Goal</th>
            <th style={{ ...th, textAlign: "right" }}>Years from now</th>
            <th style={{ ...th, textAlign: "right" }}>Age</th>
            <th style={th}>Year</th>
            <th style={{ ...th, textAlign: "right" }}>Cost today</th>
            <th style={{ ...th, textAlign: "right" }}>Cost then</th>
            <th style={{ ...th, textAlign: "right" }}>Inflation</th>
            <th style={th}>When</th>
          </tr>
        </thead>
        <tbody>
          {goals.map((g) => (
            <tr key={g.m}>
              <td style={td}>{g.name}</td>
              <td style={{ ...td, textAlign: "right" }}>{(g.m / 12).toFixed(g.m % 12 ? 1 : 0)}</td>
              <td style={{ ...td, textAlign: "right" }}>{g.age.toFixed(g.age % 1 ? 1 : 0)}</td>
              <td style={td}>{g.year}</td>
              <td style={{ ...td, textAlign: "right" }}>{num(g.today)}</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{num(g.at)}</td>
              <td style={{ ...td, textAlign: "right", color: INK.muted }}>+{Math.round((g.at / Math.max(1, g.today) - 1) * 100)}%</td>
              <td style={{ ...td, color: g.phase === "In retirement" ? INK.muted : INK.text }}>{g.phase}</td>
            </tr>
          ))}
          <tr style={{ background: INK.fill }}>
            <td style={{ ...td, fontWeight: 700 }}>Total</td>
            <td style={td} />
            <td style={td} />
            <td style={td} />
            <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{num(totalToday)}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{num(totalAt)}</td>
            <td style={td} />
            <td style={td} />
          </tr>
        </tbody>
      </table>

      <H2 note="Per plan year, nominal">Money in vs. money out</H2>
      <Box>
        <PrintBars
          height={190}
          categories={r.years.map((y) => String(y.age))}
          labelEvery={Math.ceil(r.years.length / 16)}
          yFormat={(v) => short(v, 0)}
          series={[
            { name: "Contributed", color: INK.primaryDark, values: r.years.map((y) => y.contributed) },
            { name: "Withdrawn", color: INK.grey, values: r.years.map((y) => y.withdrawn) },
            { name: "Big expenses", color: INK.danger, values: r.years.map((y) => y.bigExpenses) },
          ]}
        />
        <div style={{ display: "flex", gap: 14, fontSize: 8.5, color: INK.muted, marginTop: 2 }}>
          <LegendSwatch color={INK.primaryDark} label="Contributed" />
          <LegendSwatch color={INK.grey} label="Withdrawn for living" />
          <LegendSwatch color={INK.danger} label="Big expenses" />
        </div>
      </Box>
    </Page>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <span style={{ width: 9, height: 9, background: color, display: "inline-block", borderRadius: 2 }} />
      {label}
    </span>
  );
}
