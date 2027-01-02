import { Button, FloatingToolbar, IconButton, Input, Select, Stack, Text, Drawer, useLargeViewport } from "@twodb/blocks";
import { ListFilter, Search, Square, SquareCheck, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem } from "../parts/show.tsx";
import { TransactionDetails } from "../parts/TransactionRows.tsx";
import { useClose, useOverlay } from "../parts/close.ts";
import { Header } from "../parts/Header.tsx";
import { Aside } from "../parts/Aside.tsx";
import { dayName } from "../lib/format.ts";
import { periodLabel } from "../lib/period.ts";

export function TransactionsPage() {
  const { base, period, range, start, person } = useFincal();
  const host = useHost();
  const navigate = useNavigate();
  const close = useClose();
  const location = useLocation();
  const { id } = useParams();
  const query = new URLSearchParams(location.search);
  const [selected, setSelected] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [selecting, setSelecting] = useState(false);
  const stopSelecting = () => { setSelecting(false); setSelected([]); };
  const [filtering, setFiltering] = useOverlay("filter");
  const large = useLargeViewport();
  useEffect(() => setSelected([]), [range.firstDay, range.lastDay]);
  const q = query.get("q") ?? "";
  const kind = query.get("kind") ?? "";
  const owners = new Set(start.accounts.filter((a) => !person || a.account.owner_id === person).map((a) => a.account.id));
  const filter = { text: q || null, accounts: [...owners], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: kind ? [kind] : [], first_day: range.firstDay, last_day: range.lastDay, least: null, most: null, without_category: false, field: null, with_files: false };
  const page = useRead("transactions", "fincal.transaction.list", { filter, after: null, count: 200 });
  const set = (key: string, value: string) => { const next = new URLSearchParams(location.search); value ? next.set(key, value) : next.delete(key); void navigate(`${base}/transactions?${next}`, { replace: true, state: location.state }); };
  const remove = useQuickAction((ids: string[]) => host.call("fincal.transaction.delete", { ids }), ["transactions", "accounts", "reports"], "Transactions deleted.");
  const change = useQuickAction(() => host.call("fincal.transaction.change", { ids: selected, category: category || null, envelope: null, add_tag: null, remove_tag: null }), ["transactions", "reports"], "Category changed.");
  const exportNow = useQuickAction((format: string) => host.call("fincal.transaction.export", { filter, format }), [], (link) => { if (link) host.openFile(link); });
  const selectedItem = page.data?.transactions.find((item) => item.transaction.id === id || item.transaction.id === query.get("transaction"));
  return <>
    <Header title="Transactions" menu={[{ label: selecting ? "Done selecting" : "Select", onSelect: () => selecting ? stopSelecting() : setSelecting(true) }, { label: "Export CSV", disabled: exportNow.busy, onSelect: () => exportNow.run("csv") }, { label: "Export Excel", disabled: exportNow.busy, onSelect: () => exportNow.run("xlsx") }]} />
    {selected.length ? <FloatingToolbar label={`${selected.length} transactions selected`} placement="container"><Select aria-label="New category" value={category} onValueChange={setCategory} options={[{ value: "", label: "Keep category" }, ...start.categories.filter((c) => c.kind === "expense").map((c) => ({ value: c.id as string, label: c.name }))]} /><Button size="sm" disabled={!category || change.busy} onClick={() => { change.run(); stopSelecting(); }}>Change category</Button><IconButton label="Delete selected" size="sm" disabled={remove.busy} onClick={() => { remove.run(selected); stopSelecting(); }}><Trash2 /></IconButton><Button size="sm" variant="ghost" onClick={stopSelecting}>Cancel</Button></FloatingToolbar> : null}
    {selectedItem ? <TransactionDetails item={selectedItem} onClose={() => close(`${base}/transactions${location.search}`)} /> : null}
    <Stack direction="row" align="center" gap="sm" className="mb-3">
      <div className="min-w-0 flex-1"><Input aria-label="Search" value={q} onChange={(e) => set("q", e.target.value)} placeholder="Payee, category or note" startIcon={<Search />} /></div>
      <IconButton label={kind ? "Filter, on" : "Filter"} variant={kind ? "solid" : "outline"} aria-expanded={!!filtering} onClick={() => setFiltering(filtering ? null : "on")}><ListFilter /></IconButton>
    </Stack>
    <Aside>
      <Drawer mode="push" side="right" size={large ? 240 : 160} open={!!filtering} onOpenChange={(open) => setFiltering(open ? "on" : null)} title="Filter">
        <Stack gap="sm">
          <Text type="label">Type</Text>
          {[{ value: "", label: "All" }, { value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer" }].map((item) => <Button key={item.value} width="full" variant={kind === item.value ? "selectedHighlight" : "outline"} aria-pressed={kind === item.value} onClick={() => set("kind", item.value)}>{item.label}</Button>)}
        </Stack>
      </Drawer>
    </Aside>
    {page.error ? <Problem error={page.error} retry={() => void page.refetch()} /> : !page.data ? <Text type="body-muted">Reading transactions…</Text> : !page.data.transactions.length ? <Nothing title="No transactions match" description="Add a transaction or try a different month and search." /> : <>
      <Stack direction="row" justify="between" align="center" gap="sm" wrap className="mb-3"><Text type="caption">{page.data.transactions.length} transactions · {periodLabel(period)}</Text><Stack direction="row" gap="lg"><Text type="caption">In <Money kind="income" value={page.data.income} /></Text><Text type="caption">Out <Money kind="expense" value={page.data.spent} /></Text></Stack></Stack>
      {/* From edge to edge: what it was on the left, how much on the right. */}
      <ul className="-mx-4 divide-y divide-outline border-y border-outline">{page.data.transactions.map((item) => {
        const t = item.transaction; const categoryName = start.categories.find((c) => c.id === t.category_id)?.name ?? "Uncategorised"; const account = (id: string | null) => start.accounts.find((a) => a.account.id === id)?.account.name ?? "Account";
        const name = item.payee || (t.kind === "transfer" ? `Transfer to ${account(t.to_account_id)}` : t.kind === "income" ? "Income" : "Expense");
        const chosen = selected.includes(t.id);
        const toggle = () => setSelected((all) => chosen ? all.filter((x) => x !== t.id) : [...all, t.id]);
        return <li key={t.id}><button type="button" aria-pressed={selecting ? chosen : undefined} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-stone/50 ${chosen ? "bg-ink/10" : ""}`} onClick={() => selecting ? toggle() : void navigate(`${base}/transactions/${t.id}${location.search}`)}>
          {selecting ? <span aria-hidden>{chosen ? <SquareCheck className="size-4" /> : <Square className="size-4" />}</span> : null}
          <Stack grow gap="xs" className="min-w-0"><Text type="body-bold" className="truncate">{name}</Text><Text type="caption" className="truncate">{dayName(t.day)} · {account(t.account_id)}{t.kind === "transfer" ? "" : ` · ${categoryName}`}</Text></Stack>
          <span className="shrink-0"><Money kind={t.kind} value={t.amount} signed={t.kind === "income"} /></span>
        </button></li>;
      })}</ul>
    </>}
  </>;
}
