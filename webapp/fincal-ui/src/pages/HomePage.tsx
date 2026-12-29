import { Card, CardContent, CellColumnTrend, Figure, Figures, Grid, PageHeader, Stack, Text } from "@twodb/blocks";
import { useFincal } from "../context.tsx";
import { useRead } from "../parts/data.ts";
import { Money, Problem, SectionTitle } from "../parts/show.tsx";
import { dayToday, money, shiftMonth } from "../lib/format.ts";

export function HomePage() {
  const { who, month, start } = useFincal();
  const firstMonth = shiftMonth(month, -11);
  const spending = useRead("reports", "fincal.report.spending", { who, first_month: firstMonth, last_month: month });
  const worth = useRead("reports", "fincal.report.net_worth", { who, first_day: `${firstMonth}-01`, last_day: dayToday() });
  if (spending.error) return <Problem error={spending.error} retry={() => void spending.refetch()} />;
  if (worth.error) return <Problem error={worth.error} retry={() => void worth.refetch()} />;
  const cells = spending.data ?? [];
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(firstMonth, i));
  const totals = months.map((m) => ({ month: m, income: cells.filter((c) => c.month === m && c.kind === "income").reduce((s, c) => s + c.amount, 0), spent: cells.filter((c) => c.month === m && c.kind === "expense").reduce((s, c) => s + c.amount, 0) }));
  const income = totals.reduce((s, c) => s + c.income, 0), spent = totals.reduce((s, c) => s + c.spent, 0);
  const history = worth.data ?? [];
  const latest = history.at(-1);
  const values = history.map((d) => d.total / 100);
  const first = values[0] ?? 0, last = values.at(-1) ?? 0;
  const delta = first ? (last / first - 1) * 100 : 0;
  const trendMetrics = [{ key: "net", label: "Net worth", values: { "6m": values, "1y": values }, summaries: { "6m": money(latest?.total ?? 0), "1y": money(latest?.total ?? 0) }, delta, format: (value: number) => money(value * 100), periods: ["6m" as const, "1y" as const] }];
  return <>
    <PageHeader title="Home" description="Your household’s direction: net worth, spending, income and savings over time." />
    <Figures><Figure label="Net worth" value={<Money value={latest?.total ?? start.accounts.reduce((s, a) => s + a.balance, 0)} signed />} hint={latest ? `As at ${latest.day}` : "Current account balances"} /><Figure label="Income · 12 months" value={<Money kind="income" value={income} />} hint="Recorded income" /><Figure label="Spending · 12 months" value={<Money kind="expense" value={spent} />} hint="Recorded expenses" /><Figure label="Savings rate" value={income ? `${Math.max(0, Math.round((income - spent) / income * 100))}%` : "—"} hint={`${money(Math.max(0, income - spent))} retained`} /></Figures>
    <Grid columns="main-side" gap="lg" align="start" className="mt-6">
      <Stack gap="lg"><SectionTitle title="Net worth" description="Daily synchronized values with the last available investment prices." />{history.length ? <CellColumnTrend metrics={trendMetrics} labels={{ "6m": history.map((d) => d.day), "1y": history.map((d) => d.day), daily: [], "5y": [], lifetime: [] }} defaultPeriod="6m" /> : <Card><CardContent><Text type="body-muted">Net-worth history appears after the first server snapshot. Current balances remain available on Accounts.</Text></CardContent></Card>}</Stack>
      <Card><CardContent><Stack gap="md"><SectionTitle title="Latest allocation" />{latest ? <><Stack direction="row" justify="between"><Text type="body-muted">Cash and bank</Text><Money value={latest.cash} /></Stack><Stack direction="row" justify="between"><Text type="body-muted">Cards</Text><Money value={latest.cards} /></Stack><Stack direction="row" justify="between"><Text type="body-muted">Investments</Text><Money value={latest.holdings.reduce((s, h) => s + h.value, 0)} /></Stack><Stack direction="row" justify="between"><Text type="body-muted">Loans</Text><Money value={latest.loans} /></Stack></> : <Text type="body-muted">No historical allocation yet.</Text>}</Stack></CardContent></Card>
    </Grid>
    <Stack gap="md" className="mt-6"><SectionTitle title="Monthly cash flow" description="Income and expenses by month, independent of investment valuation." /><Card><CardContent className="p-0"><ul className="divide-y divide-outline">{totals.slice().reverse().map((row) => <li key={row.month} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-3"><Text type="body-bold">{row.month}</Text><Money kind="income" value={row.income} signed /><Money kind="expense" value={row.spent} /></li>)}</ul></CardContent></Card></Stack>
    <Stack gap="md" className="mt-6"><SectionTitle title="Spending by category" /><Grid columns="up-to-3" gap="md">{start.categories.filter((c) => c.kind === "expense" && cells.some((x) => x.category === c.id)).map((category) => <Card key={category.id}><CardContent><Stack gap="xs"><Text type="body-bold">{category.name}</Text><Money value={cells.filter((c) => c.category === category.id && c.kind === "expense").reduce((s, c) => s + c.amount, 0)} /><Text type="caption">Last 12 months</Text></Stack></CardContent></Card>)}</Grid></Stack>
  </>;
}
