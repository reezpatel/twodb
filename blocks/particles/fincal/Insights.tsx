import { ArrowDownRight, ArrowUpRight, Download } from "lucide-react";
import { useState } from "react";
import { Button, Card, CardContent, CellColumnTrend, Grid, KVField, PageHeader, Scrubber, Select, Stack, Text, type TrendMetric, type TrendPeriod } from "../../src";
import { monthlySpending, netWorth } from "./mock.tsx";
import { money, PageState, Trend } from "./show";
import type { ScreenProps } from "./types";

const assets = [
  { name: "Property", detail: "1 manually valued property", value: 7800000 },
  { name: "Investments and deposits", detail: "Shares, funds and deposits", value: 1311956 },
  { name: "Provident funds", detail: "PPF and retirement accounts", value: 682400 },
  { name: "Cash and bank", detail: "Available and allocated balances", value: 501820.62 },
];
const liabilities = [{ name: "Home loan", detail: "HDFC Bank · ends Aug 2036", value: 3842000 }, { name: "Car loan", detail: "ICICI Bank · ends Feb 2028", value: 286400 }];
const monthLabels = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const yearLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dailyLabels = Array.from({ length: 15 }, (_, index) => `${index + 1} Dec`);
const compact = (value: number) => value >= 10000000 ? `₹${(value / 10000000).toFixed(1)}Cr` : value >= 100000 ? `₹${(value / 100000).toFixed(1)}L` : value >= 1000 ? `₹${Math.round(value / 1000)}k` : `₹${Math.round(value)}`;
const homeMetrics: TrendMetric[] = [
  { key: "worth", label: "Net worth", periods: ["6m", "1y", "5y", "lifetime"] as TrendPeriod[], delta: 18.7, format: compact, values: { "6m": netWorth.map((item) => item.value), "1y": [7100000, 7240000, 7410000, 7530000, 7690000, 7820000, 8040000, 8210000, 8530000, 8740000, 9020000, 9286567], "5y": [3200000, 4180000, 5610000, 7040000, 9286567], lifetime: [850000, 1420000, 2250000, 3200000, 4180000, 5610000, 7040000, 9286567] }, summaries: { "6m": "₹92.87L", "1y": "₹92.87L", "5y": "+₹60.87L", lifetime: "+₹84.37L" } },
  { key: "expenses", label: "Expenses", periods: ["daily", "6m", "1y"] as TrendPeriod[], delta: -27.1, higherIsBetter: false, format: compact, values: { daily: [1200, 450, 3284, 980, 0, 468, 2150, 1280, 6499, 0, 2842, 1199, 1500, 720, 3284], "6m": monthlySpending.map((item) => item.value), "1y": [92400, 104200, 113400, 108900, 119200, 102400, 112400, 128900, 104800, 139200, 118600, 86420], "5y": [], lifetime: [] }, summaries: { daily: "₹86.42k", "6m": "₹86.42k", "1y": "₹13.54L" } },
  { key: "income", label: "Income", periods: ["daily", "6m", "1y"] as TrendPeriod[], delta: 8.4, format: compact, values: { daily: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 268000], "6m": [218000, 224000, 232000, 241000, 254000, 268000], "1y": [205000, 205000, 212000, 212000, 218000, 224000, 224000, 232000, 241000, 254000, 254000, 268000], "5y": [], lifetime: [] }, summaries: { daily: "₹2.68L", "6m": "₹2.68L", "1y": "₹27.95L" } },
  { key: "savings", label: "Savings rate", periods: ["6m", "1y"] as TrendPeriod[], delta: 12.6, format: (value: number) => `${Math.round(value)}%`, values: { daily: [], "6m": [43.5, 42.4, 54.8, 42.2, 53.3, 67.8], "1y": [54.9, 49.2, 46.5, 48.6, 45.3, 54.3, 48.4, 42.5, 56.4, 45.2, 53.3, 67.8], "5y": [], lifetime: [] }, summaries: { "6m": "67.8%", "1y": "50.8% avg" } },
];
const trendLabels: Record<TrendPeriod, string[]> = { daily: dailyLabels, "6m": monthLabels, "1y": yearLabels, "5y": ["2022", "2023", "2024", "2025", "2026"], lifetime: ["2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"] };

const categories = [
  { name: "Rent", detail: "1 transaction", value: 48000 },
  { name: "Groceries", detail: "8 transactions", value: 18540 },
  { name: "Dining", detail: "12 transactions", value: 9720 },
  { name: "Other", detail: "Utilities, transport and shopping", value: 10160 },
];

/** A quiet household report: current position, then the month that is changing it. */
export function NetWorthPage({ state }: ScreenProps) {
  const [month, setMonth] = useState("dec");
  return <>
    <PageHeader title="Home" description="Your household’s financial position and the month behind it." actions={<Button variant="outline"><Download /> Export</Button>} />
    <PageState state={state}>
      <section className="grid gap-4 border-b border-outline pb-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Stack gap="sm"><Text type="label">Household net worth</Text><Text as="p" type="heading-2" className="tabular-nums">{money(9286567)}</Text><Stack direction="row" align="center" gap="sm" wrap><Trend value="18.72% this year" /><Text type="caption">Assets {money(13414967)} − loans {money(4128400)}</Text></Stack></Stack>
        <Text type="caption" className="sm:text-right">As of 15 Dec 2026<br />Latest synced prices and manual asset values</Text>
      </section>
      <CellColumnTrend metrics={homeMetrics} labels={trendLabels} title="Financial trends" caption="Choose a metric and a range. Hover or use arrow keys to inspect a period." className="mt-6" />
      <Grid columns="main-side" gap="xl" align="start" className="mt-6">
        <Stack gap="xl">
          <Stack gap="md"><Stack direction="row" align="baseline" justify="between"><Text as="h2" type="heading-5">Where your money is</Text><Text type="caption">Assets and liabilities</Text></Stack><Card><CardContent className="p-0"><div className="grid md:grid-cols-2 md:divide-x md:divide-outline"><div className="p-4"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowUpRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Assets</Text></Stack><Stack gap="md">{assets.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack></div><div className="border-t border-outline p-4 md:border-t-0"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowDownRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Liabilities</Text></Stack><Stack gap="md">{liabilities.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack></div></div></CardContent></Card></Stack>
        </Stack>
        <Card hatched><CardContent><Stack gap="md"><Text type="label">December cash flow</Text><div><Text as="p" type="heading-4" className="tabular-nums">{money(181580)}</Text><Text type="caption">left after spending</Text></div><div className="grid gap-3 border-y border-outline py-4"><KVField name="Income" value={money(268000)} /><KVField name="Spent" value={money(86420)} /><KVField name="Savings rate" value="67.8%" /></div><Text type="caption">27.1% less spent than November. Transfers between your own accounts are excluded.</Text></Stack></CardContent></Card>
      </Grid>
      <section className="mt-8 border-t border-outline pt-6">
        <Stack direction="row" align="center" justify="between" gap="md" wrap className="mb-4"><Stack gap="xs"><Text as="h2" type="heading-5">Spending</Text><Text type="caption">What made up this month’s expenses</Text></Stack><Select aria-label="Spending month" value={month} onValueChange={setMonth} options={[{ value: "dec", label: "December 2026" }, { value: "nov", label: "November 2026" }, { value: "oct", label: "October 2026" }]} className="w-40" /></Stack>
        <Grid columns="main-side" gap="xl" align="start"><Card><CardContent className="p-0"><ul className="divide-y divide-outline">{categories.map((category) => <li key={category.name} className="px-4 py-3"><Stack direction="row" align="center" justify="between" gap="md" className="mb-2"><Stack gap="xs"><Text type="body">{category.name}</Text><Text type="caption">{category.detail}</Text></Stack><Text type="body" className="tabular-nums">{money(category.value)}</Text></Stack><Scrubber label={`${category.name} share of spending`} readOnly size="sm" min={0} max={48000} value={category.value} startValue=" " displayValue={`${Math.round(category.value / 86420 * 100)}%`} ticks={0} /></li>)}</ul></CardContent></Card><Text type="caption">Spending is based on entered transactions, excluding transfers between your own accounts. December is still in progress.</Text></Grid>
      </section>
    </PageState>
  </>;
}
