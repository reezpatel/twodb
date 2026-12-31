import { ArrowDownRight, ArrowUpRight, Download } from "lucide-react";
import { Badge, Button, Card, CardContent, CellColumnTrend, Grid, KVField, PageHeader, Scrubber, Stack, Text, type TrendMetric, type TrendPeriod } from "@twodb/blocks";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Problem } from "../parts/show.tsx";
import { dayName, dayToday, kindName, money, monthName, monthToday, shiftMonth } from "../lib/format.ts";
import { periodLabel } from "../lib/period.ts";
import type { NetWorthDay, SpendingCell } from "../api/fincal.ts";

const compact = (paise: number) => {
  const value = paise / 100, absolute = Math.abs(value), sign = value < 0 ? "-" : "";
  if (absolute >= 10_000_000) return `${sign}₹${(absolute / 10_000_000).toFixed(1)}Cr`;
  if (absolute >= 100_000) return `${sign}₹${(absolute / 100_000).toFixed(1)}L`;
  if (absolute >= 1000) return `${sign}₹${Math.round(absolute / 1000)}k`;
  return money(paise);
};
const sum = (cells: SpendingCell[], kind: string) => cells.filter((cell) => cell.kind === kind).reduce((total, cell) => total + cell.amount, 0);
const shortDay = (day: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const shortMonth = (month: string) => new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const yearLabel = (month: string) => month.endsWith("-12") ? month.slice(0, 4) : shortMonth(month);
const change = (first: number, last: number) => first ? (last - first) / Math.abs(first) * 100 : 0;
const monthCount = (first: string, last: string) => (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
const monthsIn = (first: string, last: string) => Array.from({ length: monthCount(first, last) }, (_, index) => shiftMonth(first, index));
const byMonth = (cells: SpendingCell[], months: string[]) => months.map((month) => ({ month, income: sum(cells.filter((cell) => cell.month === month), "income"), spent: sum(cells.filter((cell) => cell.month === month), "expense") }));
const atMonthEnd = (history: NetWorthDay[], months: string[]) => months.map((month) => history.filter((item) => item.day.slice(0, 7) === month).at(-1)?.total ?? 0);

/** The Blocks Fincal home, with one global period and real synchronized reports. */
export function HomePage() {
  const { who, period, range, start, person } = useFincal();
  const host = useHost();
  const earliest = start.earliest_day ?? dayToday();
  const firstMonth = earliest.slice(0, 7);
  const currentMonth = monthToday();
  const spending = useRead("reports", "fincal.report.spending", { who, first_month: range.firstMonth, last_month: range.lastMonth });
  const yearly = useRead("reports", "fincal.report.spending", { who, first_month: firstMonth, last_month: currentMonth });
  const worth = useRead("reports", "fincal.report.net_worth", { who, first_day: `${firstMonth}-01`, last_day: dayToday() });
  const filter = { text: null, accounts: start.accounts.filter((account) => !person || account.account.owner_id === person).map((account) => account.account.id), categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: range.firstDay, last_day: range.lastDay, least: null, most: null, without_category: false, field: null, with_files: false };
  const exportNow = useQuickAction((format: string) => host.call("fincal.transaction.export", { filter, format }), [], (link) => { if (link) host.openFile(link); });
  if (spending.error) return <Problem error={spending.error} retry={() => void spending.refetch()} />;
  if (yearly.error) return <Problem error={yearly.error} retry={() => void yearly.refetch()} />;
  if (worth.error) return <Problem error={worth.error} retry={() => void worth.refetch()} />;

  const cells = spending.data ?? [], allCells = yearly.data ?? [], history = worth.data ?? [];
  const selectedHistory = history.filter((item) => !range.lastDay || item.day <= range.lastDay);
  const latest = selectedHistory.at(-1);
  const latestTotal = latest?.total ?? start.accounts.reduce((total, account) => total + account.balance, 0);
  const assets = latest ? latest.cash + latest.cards + latest.holdings.reduce((total, item) => total + item.value, 0) : start.accounts.reduce((total, account) => total + (account.account.kind === "card" ? 0 : account.balance), 0);
  const debts = latest ? -latest.loans : 0;
  const income = sum(cells, "income"), spent = sum(cells, "expense"), retained = income - spent;
  const savings = income ? retained / income * 100 : 0;
  const previousMonth = shiftMonth(range.month, -1);
  const previousSpent = sum(allCells.filter((cell) => cell.month === previousMonth), "expense");
  const previousIncome = sum(allCells.filter((cell) => cell.month === previousMonth), "income");
  const previous = byMonth(allCells, [previousMonth])[0] ?? { income: 0, spent: 0 };
  const dailyHistory = history.filter((item) => item.day.slice(0, 7) === range.month && (!range.lastDay || item.day <= range.lastDay));
  const dailyLabels = dailyHistory.map((item) => shortDay(item.day));
  const dailyAverage = (kind: string) => dailyHistory.map(() => sum(cells, kind) / Math.max(1, dailyHistory.length) / 100);
  const sixMonths = monthsIn(shiftMonth(range.lastMonth, -5), range.lastMonth);
  const yearMonths = monthsIn(shiftMonth(range.lastMonth, -11), range.lastMonth);
  const fiveYearMonths = monthsIn(shiftMonth(range.lastMonth, -59), range.lastMonth);
  const lifetimeMonths = [...new Set(monthsIn(firstMonth, range.lastMonth).map((item) => `${item.slice(0, 4)}-12`).filter((item) => item <= range.lastMonth).concat(range.lastMonth))].sort();
  const six = byMonth(allCells, sixMonths), year = byMonth(allCells, yearMonths), fiveYears = byMonth(allCells, fiveYearMonths), lifetime = byMonth(allCells, lifetimeMonths);
  const periodSavings = (rows: { income: number; spent: number }[]) => rows.map((row) => row.income ? (row.income - row.spent) / row.income * 100 : 0);
  const trendMetrics: TrendMetric[] = [
    { key: "worth", label: "Net worth", periods: ["6m", "1y", "5y", "lifetime"], delta: change(selectedHistory[0]?.total ?? 0, latestTotal), format: (value) => compact(value * 100), values: { "6m": atMonthEnd(history, sixMonths).map((value) => value / 100), "1y": atMonthEnd(history, yearMonths).map((value) => value / 100), "5y": atMonthEnd(history, fiveYearMonths).map((value) => value / 100), lifetime: atMonthEnd(history, lifetimeMonths).map((value) => value / 100) }, summaries: { "6m": compact(latestTotal), "1y": compact(latestTotal), "5y": compact(latestTotal), lifetime: compact(latestTotal) } },
    { key: "expenses", label: "Expenses", periods: dailyHistory.length ? ["daily", "6m", "1y", "5y", "lifetime"] : ["6m", "1y", "5y", "lifetime"], delta: change(previousSpent, spent), higherIsBetter: false, format: (value) => compact(value * 100), values: { daily: dailyAverage("expense"), "6m": six.map((row) => row.spent / 100), "1y": year.map((row) => row.spent / 100), "5y": fiveYears.map((row) => row.spent / 100), lifetime: lifetime.map((row) => row.spent / 100) }, summaries: { daily: `${compact(spent)} avg/day`, "6m": compact(spent), "1y": compact(spent), "5y": compact(spent), lifetime: compact(spent) } },
    { key: "income", label: "Income", periods: dailyHistory.length ? ["daily", "6m", "1y", "5y", "lifetime"] : ["6m", "1y", "5y", "lifetime"], delta: change(previousIncome, income), format: (value) => compact(value * 100), values: { daily: dailyAverage("income"), "6m": six.map((row) => row.income / 100), "1y": year.map((row) => row.income / 100), "5y": fiveYears.map((row) => row.income / 100), lifetime: lifetime.map((row) => row.income / 100) }, summaries: { daily: `${compact(income)} avg/day`, "6m": compact(income), "1y": compact(income), "5y": compact(income), lifetime: compact(income) } },
    { key: "savings", label: "Savings rate", periods: ["6m", "1y", "5y", "lifetime"], delta: change(previous.income ? (previous.income - previous.spent) / previous.income * 100 : 0, savings), format: (value) => `${Math.round(value)}%`, values: { "6m": periodSavings(six), "1y": periodSavings(year), "5y": periodSavings(fiveYears), lifetime: periodSavings(lifetime) }, summaries: { "6m": `${Math.round(savings)}%`, "1y": `${Math.round(savings)}%`, "5y": `${Math.round(savings)}%`, lifetime: `${Math.round(savings)}%` } },
  ];
  const trendLabels: Record<TrendPeriod, string[]> = { daily: dailyLabels, "6m": sixMonths.map(shortMonth), "1y": yearMonths.map(shortMonth), "5y": fiveYearMonths.map(shortMonth), lifetime: lifetimeMonths.map(yearLabel) };
  const allocation = latest ? [
    { name: "Cash and bank", detail: "Available and allocated balances", value: latest.cash },
    ...latest.holdings.map((item) => ({ name: kindName(item.kind), detail: "Latest available valuation", value: item.value })),
  ] : start.accounts.filter((account) => account.account.kind !== "card").map((account) => ({ name: account.account.name, detail: account.account.institution || kindName(account.account.kind), value: account.balance }));
  const liabilities = latest ? [
    ...(latest.loans ? [{ name: "Loans", detail: "Outstanding balances", value: -latest.loans }] : []),
    ...(latest.cards ? [{ name: "Credit cards", detail: "Outstanding card balances", value: -latest.cards }] : []),
  ] : start.accounts.filter((account) => account.account.kind === "card" && account.balance).map((account) => ({ name: account.account.name, detail: account.account.institution || "Credit card", value: -account.balance }));
  const categories = start.categories.filter((category) => category.kind === "expense").map((category) => ({ name: category.name, value: sum(cells.filter((cell) => cell.category === category.id), "expense") })).filter((item) => item.value > 0);
  const uncategorised = sum(cells.filter((cell) => cell.category === null), "expense");
  if (uncategorised) categories.push({ name: "Uncategorised", value: uncategorised });
  categories.sort((a, b) => b.value - a.value);
  const largest = categories[0]?.value ?? 1;

  return <>
    <PageHeader title="Home" description="Your household’s financial position and the month behind it." actions={<Button variant="outline" disabled={exportNow.busy} onClick={() => exportNow.run("csv")}><Download /> Export</Button>} />
    <section className="grid gap-4 border-b border-outline pb-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <Stack gap="sm"><Text type="label">{person ? "Personal net worth" : "Household net worth"}</Text><Text as="p" type="heading-2" className="tabular-nums">{money(latestTotal)}</Text><Stack direction="row" align="center" gap="sm" wrap><Badge tone={latestTotal >= (selectedHistory[0]?.total ?? latestTotal) ? "success" : "danger"}>{Math.abs(change(selectedHistory[0]?.total ?? 0, latestTotal)).toFixed(2)}% in this period</Badge><Text type="caption">Assets {money(assets)} − liabilities {money(debts)}</Text></Stack></Stack>
      <Text type="caption" className="sm:text-right">As of {dayName(latest?.day ?? range.lastDay ?? dayToday())}<br />Latest synced prices and manual asset values</Text>
    </section>
    <CellColumnTrend metrics={trendMetrics} labels={trendLabels} title="Financial trends" caption="Choose a metric and a range. Hover or use arrow keys to inspect a period." className="mt-6" />
    <Grid columns="main-side" gap="xl" align="start" className="mt-6">
      <Stack gap="md"><Stack direction="row" align="baseline" justify="between"><Text as="h2" type="heading-5">Where your money is</Text><Text type="caption">Assets and liabilities</Text></Stack><Card><CardContent className="p-0"><div className="grid md:grid-cols-2 md:divide-x md:divide-outline"><div className="p-4"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowUpRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Assets</Text></Stack>{allocation.length ? <Stack gap="md">{allocation.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack> : <Text type="caption">Add an account or investment to see it here.</Text>}</div><div className="border-t border-outline p-4 md:border-t-0"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowDownRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Liabilities</Text></Stack>{liabilities.length ? <Stack gap="md">{liabilities.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack> : <Text type="caption">No outstanding loans or card balances.</Text>}</div></div></CardContent></Card></Stack>
      <Card hatched><CardContent><Stack gap="md"><Text type="label">{periodLabel(period)} cash flow</Text><div><Text as="p" type="heading-4" className="tabular-nums">{money(retained)}</Text><Text type="caption">left after spending</Text></div><div className="grid gap-3 border-y border-outline py-4"><KVField name="Income" value={money(income)} /><KVField name="Spent" value={money(spent)} /><KVField name="Savings rate" value={income ? `${Math.round(savings)}%` : "—"} /></div><Text type="caption">{previousSpent ? `${Math.abs(change(previousSpent, spent)).toFixed(1)}% ${spent > previousSpent ? "more" : "less"} spent than ${monthName(previousMonth)}. ` : ""}Transfers between your own accounts are excluded.</Text></Stack></CardContent></Card>
    </Grid>
    <section className="mt-8 border-t border-outline pt-6">
      <Stack gap="xs" className="mb-4"><Text as="h2" type="heading-5">Spending</Text><Text type="caption">What made up this period’s expenses</Text></Stack>
      {categories.length ? <Grid columns="main-side" gap="xl" align="start"><Card><CardContent className="p-0"><ul className="divide-y divide-outline">{categories.map((category) => <li key={category.name} className="px-4 py-3"><Stack direction="row" align="center" justify="between" gap="md" className="mb-2"><Text type="body">{category.name}</Text><Text type="body" className="tabular-nums">{money(category.value)}</Text></Stack><Scrubber label={`${category.name} share of spending`} readOnly size="sm" min={0} max={largest} value={category.value} startValue=" " displayValue={spent ? `${Math.round(category.value / spent * 100)}%` : "0%"} ticks={0} /></li>)}</ul></CardContent></Card><Text type="caption">Spending is based on entered transactions, excluding transfers between your own accounts. {period === "current" ? "This month is still in progress." : ""}</Text></Grid> : <Text type="body-muted">No expenses recorded in this period.</Text>}
    </section>
  </>;
}
