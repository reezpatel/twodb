import { CellColumnTrend, type TrendMetric, type TrendPeriod } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const labels: Record<TrendPeriod, string[]> = { daily: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "6m": ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], "1y": ["Q1", "Q2", "Q3", "Q4"], "5y": ["2022", "2023", "2024", "2025", "2026"], lifetime: ["2021", "2022", "2023", "2024", "2025", "2026"] };
const metrics: TrendMetric[] = [
  { key: "runs", label: "Workflow runs", delta: 18.2, periods: ["6m", "1y"], values: { "6m": [22000, 28000, 25000, 34000, 39000, 46000], "1y": [78000, 91000, 112000, 148000] }, summaries: { "6m": "46k", "1y": "429k" } },
  { key: "failure", label: "Failure rate", delta: -.6, higherIsBetter: false, periods: ["daily", "6m"], values: { daily: [1.2, 1.8, 1.1, 2.3, 1.6, 1.4, 1.9], "6m": [2.4, 2.1, 1.8, 2.2, 1.7, 1.9] }, summaries: { daily: "1.9%", "6m": "1.9%" }, format: (value) => `${value.toFixed(1)}%` },
  { key: "latency", label: "p95 latency", delta: -7.4, higherIsBetter: false, periods: ["daily", "6m"], values: { daily: [420, 380, 410, 350, 390, 360, 412], "6m": [580, 510, 460, 480, 430, 412] }, summaries: { daily: "412ms", "6m": "412ms" }, format: (value) => `${Math.round(value)}ms` },
  { key: "saved", label: "Hours saved", delta: 21.5, periods: ["6m", "1y"], values: { "6m": [180, 220, 205, 280, 310, 360], "1y": [520, 690, 850, 1014] }, summaries: { "6m": "360h", "1y": "3,074h" } },
];

export function CellColumnTrendExample() {
  return <AtomShowcase category="compound" title="Cell column trend" description="A multi-metric stacked-cell chart with independent time ranges, animated cells, and pointer or keyboard inspection.">
    <AtomSection id="cell-column-trend-example" title="Automation health" description="Choose a metric, then a supported period. Focus the chart and use Left/Right to inspect values; Escape clears the selection. Reduced-motion preferences disable the cell animation.">
      <div className="p-4"><CellColumnTrend metrics={metrics} labels={labels} title="Automation health" caption="A generic metric surface for operational or financial reports." defaultPeriod="6m" /></div>
    </AtomSection>
    <AtomSection id="cell-column-trend-mobile" title="Frameless with mobile carousel" description="On phones, each metric card occupies 80% of its container. Swipe or use the previous/next buttons; desktop keeps the metric list.">
      <div className="p-4"><CellColumnTrend metrics={metrics} labels={labels} title="Financial trends" frameless mobileCarousel /></div>
    </AtomSection>
    <AtomUsage label="CellColumnTrend" code={`<CellColumnTrend\n  title="Financial trends"\n  metrics={metrics}\n  labels={labels}\n  defaultPeriod="6m"\n  frameless\n  mobileCarousel\n  onPeriodChange={(period) => load(period)}\n/>`} />
  </AtomShowcase>;
}
