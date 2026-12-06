import { INK, short } from "../printTheme";
import { Box, H2, Kpis, Page, num } from "../primitives";
import { PrintAreaChart } from "../charts/PrintAreaChart";
import type { PlanInput, PlanSuccess } from "../../../../lib/plan";

/** Page 1: headline numbers, plain-English summary, corpus-over-age chart and the inputs that drive the plan. */
export function SummaryPage({
  r,
  input,
  date,
  spaceName,
  num: page,
  total,
}: {
  r: PlanSuccess;
  input: PlanInput;
  date: string;
  spaceName: string;
  num: number;
  total: number;
}) {
  const startAge = r.years[0]!.age,
    retireAge = startAge + r.yearsToRetire,
    endAge = startAge + r.endMonth / 12;
  const nExp = r.events.filter((e) => e.kind === "expense").length;
  const stepPeriods = Math.ceil(r.retireMonth / (Math.max(1, Math.round(input.stepYears)) * 12));
  const summary =
    `Save ₹${num(r.monthlySaving)} every month from age ${startAge}, increasing ${input.stepRate}% every ${input.stepYears} year${input.stepYears > 1 ? "s" : ""} ` +
    `(${stepPeriods} steps, reaching ${num(r.finalMonthlySaving)} before you stop). At ${retireAge} that gives a corpus of ${short(r.corpusAtRetirement)} ` +
    `(${short(r.realCorpusAtRetirement)} in today's money), which pays ${num(r.monthlySpendAtRetirement)}/month rising with inflation for ${r.yearsInRetirement} years, ` +
    `covers ${nExp} planned big expense${nExp === 1 ? "" : "s"}, and still leaves ${short(r.legacyAtEnd)} at age ${endAge}.`;

  const inputs: [string, string][] = [
    ["Current age", `${input.currentAge}`],
    ["Retirement age", `${input.retirementAge}`],
    ["Life expectancy", `${input.lifeExpectancy}`],
    ["Monthly spend after retirement", `${num(input.postMonthlySpend)} (today's money)`],
    ["Already saved", num(input.currentSavings)],
    ["Inflation", `${input.inflation}%`],
    ["Saving step-up", `${input.stepRate}% every ${input.stepYears} yr`],
    ["Leave behind", `${num(input.legacyAmount)} (today's money)`],
    ["Growth before / after retirement", `${input.preReturn}% / ${input.postReturn}%`],
  ];

  return (
    <Page num={page} total={total} title="Finance plan" date={date}>
      <div style={{ fontSize: 8.5, color: INK.muted, marginBottom: 8 }}>Space: {spaceName}</div>
      <Kpis
        items={[
          { label: "Save every month", value: `₹${num(r.monthlySaving)}`, sub: `rising to ₹${num(r.finalMonthlySaving)} by ${retireAge}`, tone: "accent" },
          {
            label: "Corpus at retirement",
            value: `₹${short(r.corpusAtRetirement)}`,
            sub: `age ${retireAge} · ₹${short(r.realCorpusAtRetirement)} today's money`,
          },
          { label: "Monthly spend then", value: `₹${short(r.monthlySpendAtRetirement)}`, sub: `per month · ${r.yearsInRetirement} years, inflation-linked` },
          { label: "Left behind", value: `₹${short(r.legacyAtEnd)}`, sub: `age ${endAge} · ${short(input.legacyAmount)} today's money`, tone: "warn" },
        ]}
      />
      <H2>In plain words</H2>
      <Box>
        <p style={{ margin: 0, fontSize: 10, lineHeight: 1.55 }}>{summary}</p>
      </Box>

      <H2 note="Solid: saving years · Dashed: retirement · Red ticks: big expenses">Corpus by age</H2>
      <CorpusChart r={r} />

      <H2>Assumptions</H2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "4px 16px", fontSize: 9 }}>
        {inputs.map(([k, v]) => (
          <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 8, borderBottom: `1px dotted ${INK.line}`, padding: "2px 0" }}>
            <span style={{ color: INK.muted }}>{k}</span>
            <span style={{ fontWeight: 600, textAlign: "right" }}>{v}</span>
          </div>
        ))}
      </div>
    </Page>
  );
}

function CorpusChart({ r }: { r: PlanSuccess }) {
  const pts = r.years.map((y) => ({ x: y.age, y: Math.max(0, y.balance) }));
  const startAge = r.years[0]!.age,
    endAge = startAge + r.endMonth / 12;
  // Merge goals that land on the same age into one label, then alternate label rows so neighbours don't collide.
  const byAge = new Map<number, string[]>();
  for (const e of r.events) if (e.kind === "expense") byAge.set(e.age, [...(byAge.get(e.age) ?? []), e.name]);
  const ev = [...byAge.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([x, names], i) => ({
      x,
      label: names.length > 1 ? `${names.length} goals` : names[0]!.length > 12 ? names[0]!.slice(0, 11) + "…" : names[0]!,
      row: i % 2,
    }));
  const ticks = [startAge, startAge + 10, startAge + 20, startAge + 30, startAge + 40, startAge + 50, startAge + 60].filter((t) => t <= endAge);
  return (
    <PrintAreaChart
      points={pts}
      retireX={startAge + r.yearsToRetire}
      events={ev}
      yFormat={(v) => short(v, 1)}
      xTicks={ticks}
      xLabel={(t) => `age ${t}`}
      height={230}
    />
  );
}
