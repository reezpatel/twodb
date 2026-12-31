import { ArrowDownRight, ArrowUpRight, Download } from "lucide-react";
import { Badge, Button, Card, CardContent, CellColumnTrend, Grid, KVField, PageHeader, Scrubber, Select, Stack, Text, type TrendMetric, type TrendPeriod } from "@twodb/blocks";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Problem } from "../parts/show.tsx";
import { dayName, dayToday, kindName, money, monthBounds, monthName, monthToday, shiftMonth } from "../lib/format.ts";
import type { SpendingCell } from "../api/fincal.ts";

const compact = (paise: number) => {
  const value = paise / 100;
  const absolute = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (absolute >= 10_000_000) return `${sign}₹${(absolute / 10_000_000).toFixed(1)}Cr`;
  if (absolute >= 100_000) return `${sign}₹${(absolute / 100_000).toFixed(1)}L`;
  if (absolute >= 1000) return `${sign}₹${Math.round(absolute / 1000)}k`;
  return money(paise);
};
const sum = (cells: SpendingCell[], month: string, kind: string) => cells.filter((cell) => cell.month === month && cell.kind === kind).reduce((total, cell) => total + cell.amount, 0);
const shortDay = (day: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const shortMonth = (month: string) => new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const change = (first: number, last: number) => first ? (last - first) / Math.abs(first) * 100 : 0;

/** The Blocks Fincal home, fed by the real synchronized reports. */
export function HomePage() {
  const { who, month, setMonth, start, person } = useFincal();
  const host = useHost();
  const firstMonth = shiftMonth(month, -11);
  const historyEnd = monthBounds(month).last;
  const spending = useRead("reports", "fincal.report.spending", { who, first_month: firstMonth, last_month: month });
  const worth = useRead("reports", "fincal.report.net_worth", { who, first_day: `${firstMonth}-01`, last_day: historyEnd });
  const filter = { text: null, accounts: start.accounts.filter((account) => !person || account.account.owner_id === person).map((account) => account.account.id), categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], ...monthBounds(month), least: null, most: null, without_category: false, field: null, with_files: false };
  const exportNow = useQuickAction((format: string) => host.call("fincal.transaction.export", { filter, format }), [], (link) => { if (link) host.openFile(link); });
  if (spending.error) return <Problem error={spending.error} retry={() => void spending.refetch()} />;
  if (worth.error) return <Problem error={worth.error} retry={() => void worth.refetch()} />;

  const cells = spending.data ?? [];
  const history = worth.data ?? [];
  const latest = history.at(-1);
  const latestTotal = latest?.total ?? start.accounts.reduce((total, account) => total + account.balance, 0);
  const assets = latest ? latest.cash + latest.cards + latest.holdings.reduce((total, item) => total + item.value, 0) : start.accounts.reduce((total, account) => total + (account.account.kind === "card" ? 0 : account.balance), 0);
  const debts = latest ? -latest.loans : 0;
  const months = Array.from({ length: 12 }, (_, index) => shiftMonth(firstMonth, index));
  const totals = months.map((item) => ({ month: item, income: sum(cells, item, "income"), spent: sum(cells, item, "expense") }));
  const current = totals.at(-1) ?? { income: 0, spent: 0 };
  const previous = totals.at(-2) ?? { income: 0, spent: 0 };
  const retained = current.income - current.spent;
  const savings = current.income ? retained / current.income * 100 : 0;
  const yearIncome = totals.reduce((total, item) => total + item.income, 0);
  const yearSpent = totals.reduce((total, item) => total + item.spent, 0);
  const sixMonths = months.slice(-6);
  const sixTotals = totals.slice(-6);
  const sixHistory = history.filter((item) => item.day.slice(0, 7) >= sixMonths[0]!);
  const sixDays = sixHistory.filter((item) => item.day.slice(0, 7) === month);
  const daily = sixDays.filter((item) => item.day <= dayToday()).map((item) => item.day);
  const monthLabels = sixMonths.map(shortMonth);
  const yearLabels = months.map(shortMonth);
  const dailyLabels = daily.map(shortDay);
  const dailyExpenses = daily.map((day) => sum(cells, day.slice(0, 7), "expense") / daily.length);
  const dailyIncome = daily.map((day) => sum(cells, day.slice(0, 7), "income") / daily.length);
  const yearSavings = yearIncome ? (yearIncome - yearSpent) / yearIncome * 100 : 0;
  const spendingChange = change(previous.spent, current.spent);
  const incomeChange = change(previous.income, current.income);
  const trendMetrics: TrendMetric[] = [
    { key: "worth", label: "Net worth", periods: ["6m", "1y"], delta: change(history[0]?.total ?? 0, latestTotal), format: (value) => compact(value * 100), values: { "6m": sixHistory.map((item) => item.total / 100), "1y": history.map((item) => item.total / 100) }, summaries: { "6m": compact(latestTotal), "1y": compact(latestTotal) } },
    { key: "expenses", label: "Expenses", periods: daily.length ? ["daily", "6m", "1y"] : ["6m", "1y"], delta: spendingChange, higherIsBetter: false, format: (value) => compact(value * 100), values: { daily: dailyExpenses.map((value) => value / 100), "6m": sixTotals.map((item) => item.spent / 100), "1y": totals.map((item) => item.spent / 100) }, summaries: { daily: `${compact(current.spent)} avg/day`, "6m": compact(current.spent), "1y": compact(yearSpent) } },
    { key: "income", label: "Income", periods: daily.length ? ["daily", "6m", "1y"] : ["6m", "1y"], delta: incomeChange, format: (value) => compact(value * 100), values: { daily: dailyIncome.map((value) => value / 100), "6m": sixTotals.map((item) => item.income / 100), "1y": totals.map((item) => item.income / 100) }, summaries: { daily: `${compact(current.income)} avg/day`, "6m": compact(current.income), "1y": compact(yearIncome) } },
    { key: "savings", label: "Savings rate", periods: ["6m", "1y"], delta: change(yearIncome ? (yearIncome - yearSpent) / yearIncome * 100 : 0, savings), format: (value) => `${Math.round(value)}%`, values: { "6m": sixTotals.map((item) => item.income ? (item.income - item.spent) / item.income * 100 : 0), "1y": totals.map((item) => item.income ? (item.income - item.spent) / item.income * 100 : 0) }, summaries: { "6m": `${Math.round(savings)}%`, "1y": `${Math.round(yearSavings)}% avg` } },
  ];
  const trendLabels: Record<TrendPeriod, string[]> = { daily: dailyLabels, "6m": monthLabels, "1y": yearLabels, "5y": [], lifetime: [] };
  const allocation = latest ? [
    { name: "Cash and bank", detail: "Available and allocated balances", value: latest.cash },
    ...latest.holdings.map((item) => ({ name: kindName(item.kind), detail: "Latest available valuation", value: item.value })),
  ] : start.accounts.filter((account) => account.account.kind !== "card").map((account) => ({ name: account.account.name, detail: account.account.institution || kindName(account.account.kind), value: account.balance }));
  const liabilities = latest ? [
    ...(latest.loans ? [{ name: "Loans", detail: "Outstanding balances", value: -latest.loans }] : []),
    ...(latest.cards ? [{ name: "Credit cards", detail: "Outstanding card balances", value: -latest.cards }] : []),
  ] : start.accounts.filter((account) => account.account.kind === "card" && account.balance).map((account) => ({ name: account.account.name, detail: account.account.institution || "Credit card", value: -account.balance }));
  const categories = start.categories.filter((category) => category.kind === "expense").map((category) => ({ name: category.name, value: cells.filter((cell) => cell.month === month && cell.kind === "expense" && cell.category === category.id).reduce((total, cell) => total + cell.amount, 0) })).filter((item) => item.value > 0);
  const uncategorised = cells.filter((cell) => cell.month === month && cell.kind === "expense" && cell.category === null).reduce((total, cell) => total + cell.amount, 0);
  if (uncategorised) categories.push({ name: "Uncategorised", value: uncategorised });
  categories.sort((a, b) => b.value - a.value);
  const largest = categories[0]?.value ?? 1;

  return <>
    <PageHeader title="Home" description="Your household’s financial position and the month behind it." actions={<Button variant="outline" disabled={exportNow.busy} onClick={() => exportNow.run("csv")}><Download /> Export</Button>} />
    <section className="grid gap-4 border-b border-outline pb-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <Stack gap="sm"><Text type="label">{person ? "Personal net worth" : "Household net worth"}</Text><Text as="p" type="heading-2" className="tabular-nums">{money(latestTotal)}</Text><Stack direction="row" align="center" gap="sm" wrap><Badge tone={latestTotal >= (history[0]?.total ?? latestTotal) ? "success" : "danger"}>{Math.abs(change(history[0]?.total ?? 0, latestTotal)).toFixed(2)}% over the last year</Badge><Text type="caption">Assets {money(assets)} − liabilities {money(debts)}</Text></Stack></Stack>
      <Text type="caption" className="sm:text-right">As of {dayName(latest?.day ?? dayToday())}<br />Latest synced prices and manual asset values</Text>
    </section>
    <CellColumnTrend metrics={trendMetrics} labels={trendLabels} title="Financial trends" caption="Choose a metric and a range. Hover or use arrow keys to inspect a period." className="mt-6" />
    <Grid columns="main-side" gap="xl" align="start" className="mt-6">
      <Stack gap="md"><Stack direction="row" align="baseline" justify="between"><Text as="h2" type="heading-5">Where your money is</Text><Text type="caption">Assets and liabilities</Text></Stack><Card><CardContent className="p-0"><div className="grid md:grid-cols-2 md:divide-x md:divide-outline"><div className="p-4"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowUpRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Assets</Text></Stack>{allocation.length ? <Stack gap="md">{allocation.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack> : <Text type="caption">Add an account or investment to see it here.</Text>}</div><div className="border-t border-outline p-4 md:border-t-0"><Stack direction="row" align="center" gap="xs" className="mb-4"><ArrowDownRight width={14} height={14} strokeWidth={1.25} /><Text type="label">Liabilities</Text></Stack>{liabilities.length ? <Stack gap="md">{liabilities.map((item) => <KVField key={item.name} name={<Stack gap="xs"><Text type="body">{item.name}</Text><Text type="caption">{item.detail}</Text></Stack>} value={money(item.value)} />)}</Stack> : <Text type="caption">No outstanding loans or card balances.</Text>}</div></div></CardContent></Card></Stack>
      <Card hatched><CardContent><Stack gap="md"><Text type="label">{monthName(month)} cash flow</Text><div><Text as="p" type="heading-4" className="tabular-nums">{money(retained)}</Text><Text type="caption">left after spending</Text></div><div className="grid gap-3 border-y border-outline py-4"><KVField name="Income" value={money(current.income)} /><KVField name="Spent" value={money(current.spent)} /><KVField name="Savings rate" value={current.income ? `${Math.round(savings)}%` : "—"} /></div><Text type="caption">{previous.spent ? `${Math.abs(spendingChange).toFixed(1)}% ${current.spent > previous.spent ? "more" : "less"} spent than ${monthName(shiftMonth(month, -1))}. ` : ""}Transfers between your own accounts are excluded.</Text></Stack></CardContent></Card>
    </Grid>
    <section className="mt-8 border-t border-outline pt-6">
      <Stack direction="row" align="center" justify="between" gap="md" wrap className="mb-4"><Stack gap="xs"><Text as="h2" type="heading-5">Spending</Text><Text type="caption">What made up this month’s expenses</Text></Stack><Select aria-label="Spending month" value={month} onValueChange={setMonth} options={months.slice().reverse().map((item) => ({ value: item, label: monthName(item) }))} className="w-40" /></Stack>
      {categories.length ? <Grid columns="main-side" gap="xl" align="start"><Card><CardContent className="p-0"><ul className="divide-y divide-outline">{categories.map((category) => <li key={category.name} className="px-4 py-3"><Stack direction="row" align="center" justify="between" gap="md" className="mb-2"><Text type="body">{category.name}</Text><Text type="body" className="tabular-nums">{money(category.value)}</Text></Stack><Scrubber label={`${category.name} share of spending`} readOnly size="sm" min={0} max={largest} value={category.value} startValue=" " displayValue={current.spent ? `${Math.round(category.value / current.spent * 100)}%` : "0%"} ticks={0} /></li>)}</ul></CardContent></Card><Text type="caption">Spending is based on entered transactions, excluding transfers between your own accounts. {month === monthToday() ? "This month is still in progress." : ""}</Text></Grid> : <Text type="body-muted">No expenses recorded in {monthName(month)}.</Text>}
    </section>
  </>;
}
