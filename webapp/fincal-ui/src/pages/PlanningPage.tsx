import { Button, Card, CardContent, Chip, ContextMeter, Drawer, Figure, Figures, Grid, IconButton, ItemCard, ItemCardAction, KVField, PageHeader, Scrubber, Stack, Text } from "@twodb/blocks";
import { ArrowRightLeft, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useFincal } from "../context.tsx";
import { useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { dayName, monthName, money } from "../lib/format.ts";

export function PlanningPage({ kind }: { kind: "budgets" | "envelopes" | "goals" }) {
  const { who, month, person, nameOf, openDialog } = useFincal();
  const [selected, setSelected] = useState<string | null>(null);
  const budgets = useRead("planning", "fincal.budget.list", { who, month }, kind === "budgets");
  const envelopes = useRead("planning", "fincal.envelope.list", { archived: false }, kind === "envelopes");
  const goals = useRead("planning", "fincal.goal.list", { archived: false }, kind === "goals");
  const query = kind === "budgets" ? budgets : kind === "envelopes" ? envelopes : goals;
  const dialog = openDialog;
  if (query.error) return <Problem error={query.error} retry={() => void query.refetch()} />;
  if (!query.data) return <Text type="body-muted">Reading your plans…</Text>;
  if (kind === "budgets") {
    const rows = budgets.data!;
    const total = rows.reduce((s, b) => s + b.budget.amount, 0); const spent = rows.reduce((s, b) => s + b.spent, 0);
    return <><PageHeader title={`${monthName(month)} budgets`} description="Every budget includes spending across the household. Multi-month selections use the ending month." actions={<Button onClick={() => dialog("budget")}><Plus /> New budget</Button>} />
      {!rows.length ? <Nothing title="Give a category a limit" description="A budget answers one simple question: am I spending too much here?" action={<Button onClick={() => dialog("budget")}>New budget</Button>} /> : <><Figures><Figure label="Budgeted" value={<Money value={total} />} hint={`${rows.length} household categories`} /><Figure label="Spent" value={<Money value={spent} />} hint={total ? `${Math.round(spent / total * 100)}% across all budgets` : "No limit set"} /><Figure label="Remaining" value={<Money value={Math.max(0, total - spent)} signed />} hint="Across budgeted categories" /><Figure label="Needs attention" value={String(rows.filter((b) => b.budget.amount && b.spent >= b.budget.amount * 0.8).length)} hint="At 80% or more" /></Figures><Grid columns="up-to-2" gap="lg" className="mt-6">{rows.map((info) => <BudgetCard key={info.budget.id} info={info} onEdit={() => dialog("budget", info.budget.category_id)} />)}</Grid></>}</>;
  }
  if (kind === "envelopes") {
    const rows = envelopes.data!.filter((e) => !person || e.envelope.owner_id === null || e.envelope.owner_id === person);
    const selectedRow = rows.find((e) => e.envelope.id === selected);
    return <><PageHeader title="Envelopes" description="Set money aside and keep what is left. An envelope carries its balance into next month." actions={<><Button variant="outline" onClick={() => dialog("move-money")}><ArrowRightLeft /> Move money</Button><Button onClick={() => dialog("envelope")}><Plus /> New envelope</Button></>} />
      {!rows.length ? <Nothing title="Put your first rupees aside" description="Create an envelope for a holiday, a repair or an annual bill." /> : <><Figures><Figure label="Set aside" value={<Money value={rows.reduce((s, e) => s + e.put_in, 0)} />} hint={`${rows.length} envelopes`} /><Figure label="Spent from envelopes" value={<Money value={rows.reduce((s, e) => s + e.spent, 0)} />} hint="Linked expenses" /><Figure label="Available" value={<Money value={rows.reduce((s, e) => s + e.left, 0)} signed />} hint="Reserved cash remaining" /></Figures><Grid columns="cards" gap="lg" className="mt-6">{rows.map((info) => <ItemCard key={info.envelope.id} hatched title={info.envelope.name} description={nameOf(info.envelope.owner_id)} href={`?envelope=${info.envelope.id}`} onOpen={() => setSelected(info.envelope.id)} badge={<Chip readOnly size="sm">{money(info.left)}</Chip>} footer={<><span>{info.envelope.monthly ? `${money(info.envelope.monthly)} / month` : "No automatic top-up"}</span><span>{money(info.spent)} spent</span></>} />)}</Grid></>}
      {selectedRow ? <Drawer open onOpenChange={(open) => !open && setSelected(null)} side="right" title={selectedRow.envelope.name} description="Envelope · cash reserved for spending"><Stack gap="lg"><KVField name="Reserved balance" value={money(selectedRow.left)} /><KVField name="Total put in" value={money(selectedRow.put_in)} /><KVField name="Spent" value={money(selectedRow.spent)} /><KVField name="Owner" value={nameOf(selectedRow.envelope.owner_id)} /><KVField name="Monthly top-up" value={selectedRow.envelope.monthly ? money(selectedRow.envelope.monthly) : "None"} /><Stack direction="row" gap="sm"><Button size="sm" onClick={() => dialog("move-money", selectedRow.envelope.id)}><Plus /> Add money</Button><Button size="sm" variant="outline" onClick={() => dialog("envelope", selectedRow.envelope.id)}><Pencil /> Edit</Button></Stack></Stack></Drawer> : null}
    </>;
  }
  const rows = goals.data!.filter((g) => !person || g.goal.owner_id === null || g.goal.owner_id === person);
  return <><PageHeader title="Goals" description="A target, a date and the monthly pace that gets you there." actions={<Button onClick={() => dialog("goal")}><Plus /> New goal</Button>} />
    {!rows.length ? <Nothing title="What are you saving for?" description="Choose a target and a date. Fincal will calculate the monthly pace." /> : <Grid columns="cards" gap="lg">{rows.map((info) => { const saved = info.saved + info.invested; const percent = info.goal.target ? Math.round(saved / info.goal.target * 100) : 0; return <ItemCard key={info.goal.id} hatched title={info.goal.name} description={`${nameOf(info.goal.owner_id)}${info.goal.due_on ? ` · target ${dayName(info.goal.due_on)}` : ""}`} href={`?goal=${info.goal.id}`} onOpen={() => setSelected(info.goal.id)} badge={<Chip readOnly size="sm">{money(saved)}</Chip>} footer={<><span>{info.monthly_needed !== null ? `${money(info.monthly_needed)} / month needed` : "No target date"}</span><span>{money(Math.max(0, info.goal.target - saved))} to go</span></>}><Scrubber label={`${info.goal.name} funded`} readOnly size="sm" min={0} max={info.goal.target} value={Math.min(saved, info.goal.target)} startValue={money(info.goal.target)} displayValue={`${percent}%`} tone="success" ticks={0} /><ItemCardAction><Button size="sm" variant="outline" onClick={() => dialog("contribution", info.goal.id)}>Add contribution</Button><Button size="sm" variant="ghost" onClick={() => dialog("goal", info.goal.id)}>Edit</Button></ItemCardAction></ItemCard>; })}</Grid>}
    {selected && rows.find((g) => g.goal.id === selected) ? <GoalDrawer info={rows.find((g) => g.goal.id === selected)!} close={() => setSelected(null)} /> : null}
  </>;
}
function BudgetCard({ info, onEdit }: { info: import("../api/fincal.ts").BudgetInfo; onEdit: () => void }) {
  const { start } = useFincal(); const name = start.categories.find((c) => c.id === info.budget.category_id)?.name ?? "Category"; const percent = info.budget.amount ? Math.round(info.spent / info.budget.amount * 100) : 0;
  return <Card hatched><CardContent><Stack gap="lg"><Stack direction="row" align="center" gap="md"><Stack grow><Text as="h3" type="heading-6">{name}</Text></Stack><ContextMeter label={`${name} budget`} used={info.spent} limit={info.budget.amount} display="total" formatValue={(n) => money(n)} warningAt={0.8} dangerAt={1} /><IconButton label={`Edit ${name} budget`} onClick={onEdit}><Pencil /></IconButton></Stack><Scrubber label={`${name} budget`} readOnly size="sm" min={0} max={info.budget.amount || 1} value={Math.min(info.spent, info.budget.amount)} startValue={money(info.budget.amount)} displayValue={`${percent}%`} tone={percent > 100 ? "danger" : percent >= 80 ? "warning" : "neutral"} ticks={0} /></Stack></CardContent></Card>;
}
function GoalDrawer({ info, close }: { info: import("../api/fincal.ts").GoalInfo; close: () => void }) {
  const { nameOf } = useFincal();
  return <Drawer open onOpenChange={(open) => !open && close()} side="right" title={info.goal.name} description="Goal progress and contributions"><Stack gap="lg"><KVField name="Target" value={money(info.goal.target)} /><KVField name="Contributions" value={money(info.saved)} /><KVField name="Linked investments" value={money(info.invested)} /><KVField name="Owner" value={nameOf(info.goal.owner_id)} /><SectionTitle title="Contributions" /><Stack gap="sm">{info.entries.length ? info.entries.map((entry) => <KVField key={entry.id} name={`${dayName(entry.day)} · ${entry.note || nameOf(entry.by_user)}`} value={money(entry.amount)} />) : <Text type="body-muted">No contributions yet.</Text>}</Stack></Stack></Drawer>;
}
