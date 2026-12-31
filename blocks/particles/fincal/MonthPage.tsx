import { ArrowRight, Check, ChevronRight, CircleAlert, Clock3 } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, ContextMeter, Figure, Figures, Grid, IconButton, PageHeader, Scrubber, Stack, Text } from "../../src";
import { accounts, budgets, suggestions, upcoming } from "./mock.tsx";
import { money, Money, PageState, SectionTitle, TransactionRows } from "./show";
import type { ScreenProps } from "./types";

export function MonthPage({ state, fixture, summary, go }: ScreenProps) {
  const personal = fixture.person !== "all";
  const shownBudgets = budgets.filter((budget) => budget.owner === "all");
  return <>
    <PageHeader title={`${fixture.range.label} at a glance`} description={personal ? `Your personal view of ${fixture.range.label.toLowerCase()}, with shared household plans still visible.` : "A calm view of what came in, what went out, and what needs you next."} />
    <PageState state={state} emptyTitle="Start your first month" emptyText="Add an account and a transaction. Fincal will bring the month together here." >
      <Figures>
        <Figure label="Money in" value={<Money kind="income" value={summary.income} signed />} hint={`${summary.history.filter((item) => item.kind === "income").length} income entries`} />
        <Figure label="Money out" value={<Money kind="expense" value={-summary.spent} />} hint={summary.income ? `${Math.round(summary.spent / summary.income * 100)}% of income spent` : "No income recorded"} />
        <Figure label="Left in this period" value={money(summary.income - summary.spent)} hint="After spending, before saving" />
        <Figure label="Safe to spend" value={money(42680)} hint="Until 31 Dec · planned costs kept aside" />
      </Figures>
      <Grid columns="main-side" gap="lg" align="start" className="mt-6">
        <Stack gap="xl">
          <Stack gap="md">
            <SectionTitle title="Recent activity" description="The latest typed and repeating transactions" action={<Button variant="ghost" size="sm" onClick={() => go("/fincal/transactions")}>View all <ArrowRight /></Button>} />
            <TransactionRows items={summary.history.filter((item) => !personal || item.owner === fixture.person).slice(0, 6)} onOpen={(transaction) => go(`/fincal/transactions?transaction=${transaction.id}`)} />
          </Stack>
          <Stack gap="md">
            <SectionTitle title="Budget pulse" description={`Where your money is going in ${fixture.range.label.toLowerCase()}`} action={<Button variant="ghost" size="sm" onClick={() => go("/fincal/budgets")}>All budgets <ArrowRight /></Button>} />
            <Card><CardContent className="p-0">
              <Stack direction="row" align="center" justify="between" gap="md" className="border-b border-outline px-4 py-4"><Stack gap="xs"><Text type="label">Left across these budgets</Text><Text as="p" type="heading-4" className="tabular-nums">{money(shownBudgets.reduce((total, budget) => total + Math.max(0, budget.limit - budget.spent), 0))}</Text></Stack><ContextMeter label="Combined budgets" breakdownLabel="Combined budgets" used={shownBudgets.reduce((total, budget) => total + budget.spent, 0)} limit={shownBudgets.reduce((total, budget) => total + budget.limit, 0)} breakdown={[{ label: "Total budget", tokens: shownBudgets.reduce((total, budget) => total + budget.limit, 0) }, { label: "Spent", tokens: shownBudgets.reduce((total, budget) => total + budget.spent, 0) }]} formatValue={(value) => money(value)} display="percent" warningAt={0.8} dangerAt={1} placement="top-end" /></Stack>
              <ul className="divide-y divide-outline">{shownBudgets.slice(0, 4).map((budget) => { const percent = Math.round(budget.spent / budget.limit * 100); const tone = percent > 100 ? "danger" : percent >= 80 ? "warning" : "neutral"; return <li key={budget.id} className="grid gap-2 px-4 py-3">
                <Text type="body-bold">{budget.name}</Text>
                <Scrubber label={`${budget.name} budget`} readOnly size="sm" min={0} max={budget.limit} value={Math.min(budget.spent, budget.limit)} startValue={money(budget.limit)} displayValue={`${percent}%`} tone={tone} ticks={0} />
              </li>; })}</ul></CardContent>
            </Card>
          </Stack>
        </Stack>
        <Stack gap="lg">
          <Card hatched>
            <CardContent><Stack gap="md"><Stack direction="row" align="center" justify="between"><Stack direction="row" align="center" gap="sm"><Text as="h3" type="heading-5">Needs review</Text><Badge tone="warning">4 waiting</Badge></Stack><IconButton label="Review all suggestions" size="sm" onClick={() => go("/fincal/suggestions")}><ChevronRight /></IconButton></Stack>{suggestions.slice(0, 3).map((suggestion) => <Stack key={suggestion.id} direction="row" align="center" gap="sm" className="border-t border-outline pt-3"><Stack grow><Text type="body-bold">{suggestion.title}</Text><Text type="caption">{suggestion.detail}</Text></Stack><Text type="body-bold" className="tabular-nums">{money(suggestion.amount)}</Text></Stack>)}</Stack></CardContent>
          </Card>
          <Card>
            <CardContent><Stack gap="md"><Stack direction="row" align="center" justify="between"><Stack direction="row" align="center" gap="sm"><Clock3 width={16} height={16} strokeWidth={1.25} /><Text as="h3" type="heading-5">Coming up</Text></Stack><IconButton label="Manage repeating payments" size="sm" onClick={() => go("/fincal/settings/repeating")}><ChevronRight /></IconButton></Stack>{upcoming.slice(0, 4).map((item) => <Stack key={item.title} direction="row" align="center" gap="md" className="border-b border-outline py-2 last:border-b-0"><Stack align="center" className="w-10 shrink-0 rounded-md border border-outline py-1.5"><Text type="caption-strong">{item.day}</Text><Text type="micro">{item.month}</Text></Stack><Stack grow><Text type="body-bold">{item.title}</Text><Text type="caption" truncate>{item.note}</Text></Stack><Text type="body-bold" className="tabular-nums">{money(item.amount)}</Text></Stack>)}</Stack></CardContent>
          </Card>
          {accounts.some((account) => account.changed) ? <Alert tone="warning" icon title="One account needs a look"><Text as="span" type="warning-body">Joint savings changed after its last reconciliation. </Text><button className="typ-warning-body underline underline-offset-2" onClick={() => go("/fincal/accounts/icici")}>Review the change</button></Alert> : null}
        </Stack>
      </Grid>
      <Stack direction="row" align="center" gap="sm" className="mt-6"><Check width={14} height={14} strokeWidth={1.25} className="typ-success" /><Text type="caption">Balances checked against your last saved entries · prices from the previous market close</Text><CircleAlert width={14} height={14} strokeWidth={1.25} /></Stack>
    </PageState>
  </>;
}
