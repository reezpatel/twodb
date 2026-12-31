import { Alert, Button, Card, CardContent, ContextMeter, Figure, Figures, Grid, PageHeader, Scrubber, Stack, Text } from "@twodb/blocks";
import { ArrowRight, CircleAlert } from "lucide-react";
import { useNavigate } from "react-router";
import { useFincal } from "../context.tsx";
import { useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { TransactionRows } from "../parts/TransactionRows.tsx";
import { monthName } from "../lib/format.ts";
import { periodLabel } from "../lib/period.ts";

export function MonthPage() {
  const { base, who, month, period, range, start, person } = useFincal();
  const navigate = useNavigate();
  const go = (path: string) => void navigate(`${base}${path}${location.search}`);
  const overview = useRead("reports", "fincal.report.overview", { who, month });
  const spending = useRead("reports", "fincal.report.spending", { who, first_month: range.firstMonth, last_month: range.lastMonth }, period !== "current");
  const transactions = useRead("transactions", "fincal.transaction.list", { filter: { text: null, accounts: [], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: range.firstDay, last_day: range.lastDay, least: null, most: null, without_category: false, field: null, with_files: false }, after: null, count: 10 }, period !== "current");
  const error = overview.error || (period !== "current" && (spending.error || transactions.error));
  if (error) return <Problem error={error} retry={() => { void overview.refetch(); void spending.refetch(); void transactions.refetch(); }} />;
  const current = overview.data;
  if (!current || (period !== "current" && (!spending.data || !transactions.data))) return <Text type="body-muted">Calculating this period…</Text>;
  const data = period === "current" ? current : (() => {
    const cells = spending.data!;
    const income = cells.filter((cell) => cell.kind === "income").reduce((total, cell) => total + cell.amount, 0);
    const spent = cells.filter((cell) => cell.kind === "expense").reduce((total, cell) => total + cell.amount, 0);
    const budgets = current.budgets.map((budget) => ({ ...budget, spent: cells.filter((cell) => cell.kind === "expense" && cell.category === budget.budget.category_id).reduce((total, cell) => total + cell.amount, 0) }));
    return { ...current, income, spent, budgets, latest: transactions.data!.transactions };
  })();
  return <>
    <PageHeader title={period === "current" ? `${monthName(month)} at a glance` : `${periodLabel(period)} at a glance`} description={person ? "Your personal view, with shared household plans still visible." : "What came in, what went out, and what needs you next."} />
    {!start.accounts.length ? <Nothing title="Start your first month" description="Add an account, then record your first income or expense. No bank connection is needed." /> : <>
      <Figures>
        <Figure label="Money in" value={<Money kind="income" value={data.income} signed />} hint="Income in this period" />
        <Figure label="Money out" value={<Money kind="expense" value={data.spent} />} hint={data.income ? `${Math.round(data.spent / data.income * 100)}% of income spent` : "No income recorded"} />
        <Figure label="Left" value={<Money value={data.income - data.spent} signed />} hint="After income and expenses" />
        <Figure label="Net worth" value={<Money value={data.net_worth} />} hint="Accounts, investments and loans" />
      </Figures>
      <Grid columns="main-side" gap="lg" align="start" className="mt-6">
        <Stack gap="xl">
          <Stack gap="md"><SectionTitle title="Recent activity" description="The latest typed and repeating transactions" action={<Button variant="ghost" size="sm" onClick={() => go("/transactions")}>View all <ArrowRight /></Button>} /><TransactionRows items={data.latest} /></Stack>
          <Stack gap="md"><SectionTitle title="Budget pulse" description={period === "current" ? "Household category spending this month" : `Period spending against ${monthName(month)} limits`} action={<Button variant="ghost" size="sm" onClick={() => go("/budgets")}>All budgets <ArrowRight /></Button>} />
            {data.budgets.length ? <Card><CardContent className="p-0"><ul className="divide-y divide-outline">{data.budgets.slice(0, 5).map((budget) => {
              const percent = budget.budget.amount ? Math.round(budget.spent / budget.budget.amount * 100) : 0;
              const category = start.categories.find((c) => c.id === budget.budget.category_id)?.name ?? "Category";
              return <li key={budget.budget.id} className="grid gap-2 px-4 py-3"><Stack direction="row" justify="between"><Text type="body-bold">{category}</Text><Text type="caption"><Money value={budget.spent} /> of <Money value={budget.budget.amount} /></Text></Stack><Scrubber label={`${category} budget`} readOnly size="sm" min={0} max={budget.budget.amount || 1} value={Math.min(budget.spent, budget.budget.amount)} startValue={String(percent)} displayValue={`${percent}%`} tone={percent > 100 ? "danger" : percent >= 80 ? "warning" : "neutral"} ticks={0} /></li>;
            })}</ul></CardContent></Card> : <Nothing title="No budgets for this month" description="Set a category limit to keep an eye on household spending." action={<Button onClick={() => go("/budgets")}>Open budgets</Button>} />}
          </Stack>
        </Stack>
        <Stack gap="lg">
          <Card><CardContent><Stack gap="md"><SectionTitle title="Coming up" /><Stack gap="sm">{data.upcoming.length ? data.upcoming.map((item) => <Stack key={`${item.kind}-${item.id}`} direction="row" align="center" justify="between" gap="sm"><Stack gap="xs"><Text type="body-bold">{item.name}</Text><Text type="caption">{item.day} · {item.kind}</Text></Stack><Money value={item.amount} /></Stack>) : <Text type="body-muted">No scheduled payments, card dues, loan payments or maturing deposits.</Text>}</Stack></Stack></CardContent></Card>
          {start.waiting ? <Alert tone="info" icon={<CircleAlert />} title={`${start.waiting} items to review`} action={{ label: "Review", onClick: () => go("/suggestions") }}>Repeating payments and transfers wait for your decision.</Alert> : null}
          <Card><CardContent><Stack gap="md"><SectionTitle title="Combined budgets" />{data.budgets.length ? <ContextMeter label="Combined budgets" used={data.budgets.reduce((s, b) => s + b.spent, 0)} limit={data.budgets.reduce((s, b) => s + b.budget.amount, 0)} display="percent" formatValue={(n) => String(n)} warningAt={0.8} dangerAt={1} /> : <Text type="body-muted">Nothing budgeted yet.</Text>}</Stack></CardContent></Card>
        </Stack>
      </Grid>
    </>}
  </>;
}
