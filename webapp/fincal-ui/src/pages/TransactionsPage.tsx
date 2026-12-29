import { Badge, Button, Card, CardContent, Checkbox, Field, FloatingToolbar, Grid, IconButton, Input, PageHeader, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { ChevronLeft, ChevronRight, Download, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem } from "../parts/show.tsx";
import { TransactionDetails } from "../parts/TransactionRows.tsx";
import { dayName, monthBounds, monthName, shiftMonth } from "../lib/format.ts";

export function TransactionsPage() {
  const { base, month, setMonth, start, person } = useFincal();
  const host = useHost();
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const query = new URLSearchParams(location.search);
  const [selected, setSelected] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const q = query.get("q") ?? "";
  const kind = query.get("kind") ?? "";
  const bounds = monthBounds(month);
  const owners = new Set(start.accounts.filter((a) => !person || a.account.owner_id === person).map((a) => a.account.id));
  const filter = { text: q || null, accounts: [...owners], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: kind ? [kind] : [], first_day: bounds.first, last_day: bounds.last, least: null, most: null, without_category: false, field: null, with_files: false };
  const page = useRead("transactions", "fincal.transaction.list", { filter, after: null, count: 200 });
  const set = (key: string, value: string) => { const next = new URLSearchParams(location.search); value ? next.set(key, value) : next.delete(key); void navigate(`${base}/transactions?${next}`, { replace: true }); };
  const remove = useQuickAction((ids: string[]) => host.call("fincal.transaction.delete", { ids }), ["transactions", "accounts", "reports"], "Transactions deleted.");
  const change = useQuickAction(() => host.call("fincal.transaction.change", { ids: selected, category: category || null, envelope: null, add_tag: null, remove_tag: null }), ["transactions", "reports"], "Category changed.");
  const exportNow = useQuickAction((format: string) => host.call("fincal.transaction.export", { filter, format }), [], (link) => { if (link) host.openFile(link); });
  const selectedItem = page.data?.transactions.find((item) => item.transaction.id === id || item.transaction.id === query.get("transaction"));
  return <>
    <PageHeader title="Transactions" description="Every rupee, entered by you. Search, filter, correct and export without a bank connection." actions={<Stack direction="row" gap="xs"><Button variant="outline" disabled={exportNow.busy} onClick={() => exportNow.run("csv")}><Download /> CSV</Button><Button variant="outline" disabled={exportNow.busy} onClick={() => exportNow.run("xlsx")}><Download /> Excel</Button></Stack>} />
    {selected.length ? <FloatingToolbar label={`${selected.length} transactions selected`} placement="container"><Select aria-label="New category" value={category} onValueChange={setCategory} options={[{ value: "", label: "Keep category" }, ...start.categories.filter((c) => c.kind === "expense").map((c) => ({ value: c.id as string, label: c.name }))]} /><Button size="sm" disabled={!category || change.busy} onClick={() => { change.run(); setSelected([]); }}>Change category</Button><Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button></FloatingToolbar> : null}
    {selectedItem ? <TransactionDetails item={selectedItem} onClose={() => void navigate(`${base}/transactions${location.search}`)} /> : null}
    <Grid columns="up-to-3" gap="md" className="mb-4"><Field label="Search"><Input value={q} onChange={(e) => set("q", e.target.value)} placeholder="Payee, category or note" startIcon={<Search />} /></Field><Field label="Type"><Select value={kind} onValueChange={(v) => set("kind", v)} options={[{ value: "", label: "Income, expenses and transfers" }, ...["expense", "income", "transfer"].map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))]} /></Field><Field label="Period"><Stack direction="row" gap="xs"><IconButton label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></IconButton><Input type="month" aria-label="Transaction month" value={month} onChange={(e) => setMonth(e.target.value)} /><IconButton label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></IconButton></Stack></Field></Grid>
    {page.error ? <Problem error={page.error} retry={() => void page.refetch()} /> : !page.data ? <Text type="body-muted">Reading transactions…</Text> : !page.data.transactions.length ? <Nothing title="No transactions match" description="Add a transaction or try a different month and search." /> : <>
      <Stack direction="row" justify="between" align="center" className="mb-3"><Text type="caption">{page.data.transactions.length} transactions · {monthName(month)}</Text><Stack direction="row" gap="lg"><Text type="caption">In <Money kind="income" value={page.data.income} /></Text><Text type="caption">Out <Money kind="expense" value={page.data.spent} /></Text></Stack></Stack>
      <Card><CardContent className="p-0"><Table><TableHeader><TableRow><TableHead className="w-10"><Checkbox size="sm" aria-label="Select all transactions" checked={selected.length === page.data.transactions.length} onCheckedChange={(checked) => setSelected(checked ? page.data!.transactions.map((i) => i.transaction.id as string) : [])} /></TableHead><TableHead>Payee</TableHead><TableHead>Date</TableHead><TableHead>Category</TableHead><TableHead>Account</TableHead><TableHead align="end">Amount</TableHead><TableHead /></TableRow></TableHeader><TableBody>{page.data.transactions.map((item) => {
        const t = item.transaction; const categoryName = start.categories.find((c) => c.id === t.category_id)?.name ?? "Uncategorised"; const account = start.accounts.find((a) => a.account.id === t.account_id)?.account.name ?? "Account";
        return <TableRow key={t.id} data-state={selected.includes(t.id) ? "selected" : undefined}><TableCell><Checkbox size="sm" aria-label={`Select ${item.payee}`} checked={selected.includes(t.id)} onCheckedChange={(checked) => setSelected((all) => checked ? [...all, t.id] : all.filter((x) => x !== t.id))} /></TableCell><TableCell><button type="button" className="text-left underline-offset-4 hover:underline" onClick={() => void navigate(`${base}/transactions/${t.id}${location.search}`)}>{item.payee || t.kind}</button></TableCell><TableCell>{dayName(t.day)}</TableCell><TableCell><Badge>{categoryName}</Badge></TableCell><TableCell>{account}</TableCell><TableCell align="end"><Money kind={t.kind} value={t.amount} signed={t.kind === "income"} /></TableCell><TableCell><IconButton label={`Delete ${item.payee || "transaction"}`} size="sm" onClick={() => remove.run([t.id])}><Trash2 /></IconButton></TableCell></TableRow>;
      })}</TableBody></Table></CardContent></Card>
    </>}
  </>;
}
