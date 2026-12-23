import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "../../lib/host-router";
import { Hourglass } from "lucide-react";
import { Button, Field, FincalPageBody, FincalPageHeader, Input, SectionCard, SegmentedControl, StatCard } from "@twodb/blocks";
import { useSpace } from "../../lib/space";
import { CALCULATORS, type Calculator, type Stat as CalcStat } from "../../lib/calc";
import { pct } from "../../lib/format";
import { LineChart } from "../../components/Charts";

function show(s: CalcStat, money: (n: number) => string) {
  if (typeof s.value === "string") return s.value;
  return s.kind === "money" ? money(s.value) : s.kind === "pct" ? pct(s.value, 2) : String(s.value);
}

function CalcView({ calc }: { calc: Calculator }) {
  const { money, compact } = useSpace();
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(calc.fields.map((f) => [f.key, String(f.value)])));
  const numeric = useMemo(() => Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Number(v)])), [vals]);
  const valid = Object.values(numeric).every((n) => Number.isFinite(n) && n >= 0);
  const result = useMemo(() => {
    try {
      return valid ? calc.run(numeric) : null;
    } catch {
      return null;
    }
  }, [calc, numeric, valid]);

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <SectionCard span="wide">
        <p className="mb-4 text-sm text-ink-muted">{calc.blurb}</p>
        <div className="flex flex-col gap-3">
          {calc.fields.map((f) => (
            <Field key={f.key} label={f.label + (f.suffix ? ` (${f.suffix})` : "")}>
              <Input type="number" min={f.min ?? 0} step={f.step ?? 1} value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />
            </Field>
          ))}
        </div>
      </SectionCard>
      <div className="flex flex-col gap-4 lg:col-span-3">
        {!result ? (
          <SectionCard>
            <p className="text-sm text-ink-muted">Enter valid, non-negative numbers.</p>
          </SectionCard>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {result.stats.map((s) => (
                <StatCard key={s.label} label={s.label} value={<span className="text-xl">{show(s, money)}</span>} tone={s.tone} />
              ))}
            </div>
            {result.note ? <p className="text-sm text-ink-muted">{result.note}</p> : null}
            {result.chart ? (
              <SectionCard title={result.chart.title}>
                <LineChart area fmt={compact} labels={result.chart.labels} series={result.chart.series} />
              </SectionCard>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export function CalculatorsPage() {
  // /calculators redirects to finance-planning; a missing/unknown id falls back to the first quick calculator.
  const { calcId } = useParams();
  const { spaceId } = useSpace();
  const nav = useNavigate();
  const calc = CALCULATORS.find((c) => c.id === calcId) ?? CALCULATORS[0];
  return (
    <FincalPageBody width="wide">
      <FincalPageHeader title={calc.title} subtitle="Quick what-if — nothing here is saved or touches your data" />
      <div className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            className="flex-wrap"
            options={CALCULATORS.map((c) => ({ value: c.id, label: c.title }))}
            value={calc.id}
            onChange={(id) => nav(`/s/${spaceId}/calculators/${id}`)}
          />
          <Button asChild variant="ghost" size="xs" className="gap-1 text-ink-muted">
            <Link to={`/s/${spaceId}/retirement`}>
              <Hourglass className="size-3.5" />
              Retirement planner →
            </Link>
          </Button>
        </div>
      </div>
      <CalcView calc={calc} key={calc.id} />
    </FincalPageBody>
  );
}
