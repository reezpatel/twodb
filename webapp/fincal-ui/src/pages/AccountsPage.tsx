import { useState } from "react";
import { Alert, Badge, Button, ContextMeter, Figure, Figures, Grid, ItemCard, ItemCardAction, Stack, Text, useLargeViewport, Field, Input, IconButton } from "@twodb/blocks";
import { AlertTriangle, CreditCard, Landmark, Plus, Wallet, Scale, Check } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { List, Row } from "../parts/List.tsx";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { TransactionRows } from "../parts/TransactionRows.tsx";
import { dayName, kindName, money } from "../lib/format.ts";
import { Header } from "../parts/Header.tsx";

export function AccountsPage() {
  const { base, who } = useFincal();
  const { id } = useParams();
  const navigate = useNavigate();
  const host = useHost();
  const large = useLargeViewport();
  const accounts = useRead("accounts", "fincal.account.list", { who, archived: false });
  const remove = useQuickAction((account: string) => host.call("fincal.account.delete", { id: account }), ["accounts", "reports"], "Account deleted.");
  if (accounts.error) return <Problem error={accounts.error} retry={() => void accounts.refetch()} />;
  const data = accounts.data ?? [];
  const selected = data.find((a) => a.account.id === id);
  const openDialog = (dialog: string, account?: string) => { const q = new URLSearchParams(location.search); q.set("dialog", dialog); if (account) q.set("id", account); void navigate(`${location.pathname}?${q}`); };
  if (selected) return <AccountDetails id={selected.account.id} info={selected} onEdit={() => openDialog("account", selected.account.id)} onReconcile={() => openDialog("reconcile", selected.account.id)} onDelete={() => void remove.start(selected.account.id).then(() => navigate(`${base}/accounts${location.search}`), () => {})} deleting={remove.busy} />;
  const add = <Button onClick={() => openDialog("account")}><Plus /> Add account</Button>;
  const totals = data.reduce((all, item) => { all[item.account.kind] = (all[item.account.kind] ?? 0) + item.balance; all.total = (all.total ?? 0) + item.balance; return all; }, { total: 0 } as Record<string, number>);
  return <>
    <Header title="Accounts" />
    {!accounts.data ? <Text type="body-muted">Reading balances…</Text> : !data.length ? <Nothing title="Add your first account" description="A balance and a name are enough. No bank credentials or statement import needed." action={add} /> : <>
      {large ? <Figures><Figure label="Cash and bank" value={<Money value={(totals.bank ?? 0) + (totals.cash ?? 0) + (totals.wallet ?? 0)} />} hint={`${data.filter((a) => a.account.kind !== "card").length} accounts`} /><Figure label="Card balance" value={<Money value={totals.card ?? 0} />} hint="Negative is owed" /><Figure label="Net account balance" value={<Money value={totals.total ?? 0} signed />} hint="Cards subtracted" /><Figure label="Needs review" value={String(data.filter((a) => a.changed_since).length)} hint="Reconciled periods changed" /></Figures> : null}
      {large ? <Grid columns="cards" gap="lg" className="mt-6">{data.map(({ account, balance, due, changed_since, last_reconciled }) => <ItemCard key={account.id} hatched media={account.kind === "card" ? <CreditCard /> : account.kind === "bank" ? <Landmark /> : <Wallet />} title={account.name} description={[account.institution, account.holder].filter(Boolean).join(" · ") || undefined} href={`${base}/accounts/${account.id}${location.search}`} onOpen={() => void navigate(`${base}/accounts/${account.id}${location.search}`)} badge={changed_since ? <Badge tone="warning">Changed</Badge> : last_reconciled ? <Badge tone="success">Reconciled</Badge> : <Badge>{kindName(account.kind)}</Badge>} footer={<Money value={balance} signed />}>
        {account.kind === "card" && account.credit_limit ? <Stack gap="xs"><Stack direction="row" justify="between"><Text type="caption">Credit used</Text><Text type="caption-strong">{Math.round(Math.max(0, -balance) / account.credit_limit * 100)}%</Text></Stack><ContextMeter label={`${account.name} credit limit`} used={Math.max(0, -balance)} limit={account.credit_limit} display="percent" formatValue={(n) => money(n)} />{due ? <Text type="caption">{money(due.amount)} due {dayName(due.day)}</Text> : null}</Stack> : null}
        {changed_since ? <ItemCardAction><Button size="sm" variant="outlineWarning" onClick={() => openDialog("reconcile", account.id)}><AlertTriangle /> Review difference</Button></ItemCardAction> : null}
      </ItemCard>)}</Grid> : <List label="Accounts">{data.map(({ account, balance, changed_since }) => <Row key={account.id} title={account.name} sub={[kindName(account.kind), account.institution, account.holder, changed_since ? "Changed since reconciled" : ""].filter(Boolean).join(" · ")} value={<Money value={balance} signed />} onOpen={() => void navigate(`${base}/accounts/${account.id}${location.search}`)} />)}</List>}
    </>}
  </>;
}
function AccountDetails({ id, info, onEdit, onReconcile, onDelete, deleting }: { id: string; info: import("../api/fincal.ts").AccountInfo; onEdit: () => void; onReconcile: () => void; onDelete: () => void; deleting: boolean }) {
   
  const host = useHost();
  const [holder, setHolder] = useState(info.account.holder ?? "");
  const changed = holder.trim() !== (info.account.holder ?? "");
  const give = useQuickAction((name: string) => host.call("fincal.account.save", { account: { ...info.account, holder: name || null } }), ["accounts", "transactions", "reports"], "Owner saved.");
  const transactions = useRead("transactions", "fincal.transaction.list", { filter: { text: null, accounts: [id], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: null, last_day: null, least: null, most: null, without_category: false, field: null, with_files: false }, after: null, count: 100 });
  const { account, balance, last_reconciled, difference, changed_since } = info;
  return <>
    <Header title={account.name} action={{ label: "Reconcile account", icon: <Scale />, onSelect: onReconcile }} menu={[{ label: "Edit account", onSelect: onEdit }, { label: "Delete account", disabled: deleting, onSelect: onDelete }]} />
    {changed_since ? <Alert tone="warning" icon title="A reconciled period has changed" className="mb-4">Transactions on or before {changed_since} no longer produce the saved reconciliation. Review the difference before relying on this balance.</Alert> : null}
    <form onSubmit={(event) => { event.preventDefault(); if (changed && !give.busy) void give.run(holder.trim()); }}>
      <Field label="Owner"><Stack direction="row" gap="sm"><div className="min-w-0 flex-1"><Input value={holder} onChange={(event) => setHolder(event.target.value)} maxLength={100} placeholder="Name to show" /></div>{changed ? <IconButton type="submit" label="Save owner" variant="outline" disabled={give.busy}><Check /></IconButton> : null}</Stack></Field>
    </form>
    <div className="mt-3" />
    <Figures><Figure label="Current balance" value={<Money value={balance} signed />} hint={`Opening balance ${money(account.opening)}`} />{account.credit_limit ? <Figure label="Available credit" value={<Money value={Math.max(0, (account.credit_limit ?? 0) + balance)} />} hint={`Limit ${money(account.credit_limit)}`} /> : null}<Figure label="Last reconciled" value={last_reconciled ? dayName(last_reconciled.day) : "Never"} hint={difference !== null && difference !== undefined ? `Saved difference ${money(difference)}` : "Compare with your bank"} /></Figures>
    <Stack gap="md" className="mt-6"><SectionTitle title="Activity" /><TransactionRows items={transactions.data?.transactions ?? []} /></Stack>
  </>;
}
