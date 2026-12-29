import { Alert, Badge, Button, ContextMeter, Figure, Figures, Grid, IconButton, ItemCard, ItemCardAction, PageHeader, Stack, Text } from "@twodb/blocks";
import { AlertTriangle, CreditCard, Landmark, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { TransactionRows } from "../parts/TransactionRows.tsx";
import { dayName, kindName, money } from "../lib/format.ts";

export function AccountsPage() {
  const { base, who, nameOf, me } = useFincal();
  const { id } = useParams();
  const navigate = useNavigate();
  const host = useHost();
  const accounts = useRead("accounts", "fincal.account.list", { who, archived: false });
  const remove = useQuickAction((account: string) => host.call("fincal.account.delete", { id: account }), ["accounts", "reports"], "Account deleted.");
  if (accounts.error) return <Problem error={accounts.error} retry={() => void accounts.refetch()} />;
  const data = accounts.data ?? [];
  const selected = data.find((a) => a.account.id === id);
  const openDialog = (dialog: string, account?: string) => { const q = new URLSearchParams(location.search); q.set("dialog", dialog); if (account) q.set("id", account); void navigate(`${location.pathname}?${q}`); };
  if (selected) return <AccountDetails id={selected.account.id} info={selected} onEdit={() => openDialog("account", selected.account.id)} onReconcile={() => openDialog("reconcile", selected.account.id)} />;
  const add = <Button onClick={() => openDialog("account")}><Plus /> Add account</Button>;
  const totals = data.reduce((all, item) => { all[item.account.kind] = (all[item.account.kind] ?? 0) + item.balance; all.total = (all.total ?? 0) + item.balance; return all; }, { total: 0 } as Record<string, number>);
  return <>
    <PageHeader title="Accounts" description="One household view, with a clear owner for every bank account, card, wallet and cash balance." actions={add} />
    {!accounts.data ? <Text type="body-muted">Reading balances…</Text> : !data.length ? <Nothing title="Add your first account" description="A balance and a name are enough. No bank credentials or statement import needed." action={add} /> : <>
      <Figures><Figure label="Cash and bank" value={<Money value={(totals.bank ?? 0) + (totals.cash ?? 0) + (totals.wallet ?? 0)} />} hint={`${data.filter((a) => a.account.kind !== "card").length} accounts`} /><Figure label="Card balance" value={<Money value={totals.card ?? 0} />} hint="Negative is owed" /><Figure label="Net account balance" value={<Money value={totals.total ?? 0} signed />} hint="Cards subtracted" /><Figure label="Needs review" value={String(data.filter((a) => a.changed_since).length)} hint="Reconciled periods changed" /></Figures>
      <Grid columns="cards" gap="lg" className="mt-6">{data.map(({ account, balance, due, changed_since, last_reconciled }) => <ItemCard key={account.id} hatched media={account.kind === "card" ? <CreditCard /> : account.kind === "bank" ? <Landmark /> : <Wallet />} title={account.name} description={`${account.institution || kindName(account.kind)} · ${nameOf(account.owner_id)}`} href={`${base}/accounts/${account.id}${location.search}`} onOpen={() => void navigate(`${base}/accounts/${account.id}${location.search}`)} badge={changed_since ? <Badge tone="warning">Changed</Badge> : last_reconciled ? <Badge tone="success">Reconciled</Badge> : <Badge>{kindName(account.kind)}</Badge>} footer={<><span>{nameOf(account.owner_id)}</span><Money value={balance} signed /></>}>
        {account.kind === "card" && account.credit_limit ? <Stack gap="xs"><Stack direction="row" justify="between"><Text type="caption">Credit used</Text><Text type="caption-strong">{Math.round(Math.max(0, -balance) / account.credit_limit * 100)}%</Text></Stack><ContextMeter label={`${account.name} credit limit`} used={Math.max(0, -balance)} limit={account.credit_limit} display="percent" formatValue={(n) => money(n)} />{due ? <Text type="caption">{money(due.amount)} due {dayName(due.day)}</Text> : null}</Stack> : null}
        {changed_since ? <ItemCardAction><Button size="sm" variant="outlineWarning" onClick={() => openDialog("reconcile", account.id)}><AlertTriangle /> Review difference</Button></ItemCardAction> : null}
        <ItemCardAction><Button size="sm" variant="outline" onClick={() => openDialog("reconcile", account.id)}>Reconcile</Button>{account.owner_id === me.user ? <><IconButton label={`Edit ${account.name}`} size="sm" onClick={() => openDialog("account", account.id)}><Pencil /></IconButton><IconButton label={`Delete ${account.name}`} size="sm" disabled={remove.busy} onClick={() => remove.run(account.id)}><Trash2 /></IconButton></> : null}</ItemCardAction>
      </ItemCard>)}</Grid>
    </>}
  </>;
}
function AccountDetails({ id, info, onEdit, onReconcile }: { id: string; info: import("../api/fincal.ts").AccountInfo; onEdit: () => void; onReconcile: () => void }) {
  const { nameOf } = useFincal();
  const transactions = useRead("transactions", "fincal.transaction.list", { filter: { text: null, accounts: [id], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: null, last_day: null, least: null, most: null, without_category: false, field: null, with_files: false }, after: null, count: 100 });
  const { account, balance, last_reconciled, difference, changed_since } = info;
  return <>
    <PageHeader eyebrow={<Text type="caption">Accounts</Text>} title={account.name} description={`${account.institution || kindName(account.kind)} · ${nameOf(account.owner_id)}`} actions={<><Button variant="outline" onClick={onReconcile}>Reconcile account</Button><Button variant="outline" onClick={onEdit}>Edit account</Button></>} />
    {changed_since ? <Alert tone="warning" icon title="A reconciled period has changed" className="mb-4">Transactions on or before {changed_since} no longer produce the saved reconciliation. Review the difference before relying on this balance.</Alert> : null}
    <Figures><Figure label="Current balance" value={<Money value={balance} signed />} hint={`Opening balance ${money(account.opening)}`} />{account.credit_limit ? <Figure label="Available credit" value={<Money value={Math.max(0, (account.credit_limit ?? 0) + balance)} />} hint={`Limit ${money(account.credit_limit)}`} /> : null}<Figure label="Last reconciled" value={last_reconciled ? dayName(last_reconciled.day) : "Never"} hint={difference !== null && difference !== undefined ? `Saved difference ${money(difference)}` : "Compare with your bank"} /></Figures>
    <Stack gap="md" className="mt-6"><SectionTitle title="Activity" description="A transfer changes both accounts in one entry." /><TransactionRows items={transactions.data?.transactions ?? []} /></Stack>
  </>;
}
