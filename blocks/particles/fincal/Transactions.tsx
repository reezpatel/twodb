import { CalendarDays, ChevronLeft, ChevronRight, Download, Ellipsis, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Attachments, Avatar, Badge, KVField, Button, Card, CardContent, Checkbox, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, FloatingToolbar, Grid, IconButton, Input, PageHeader, Select, Stack, Table, Textarea, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "../../src";
import { novemberTransactions, octoberTransactions, transactions as seedTransactions } from "./mock.tsx";
import { Money, PageState } from "./show";
import type { ScreenProps, Transaction } from "./types";
import type { AttachmentItem } from "../../src";

export function TransactionsPage({ state, fixture, query, go, toast }: ScreenProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const set = (key: string, value: string) => { const next = new URLSearchParams(query); value ? next.set(key, value) : next.delete(key); go(`/fincal/transactions?${next}`); };
  const text = query.get("q") ?? "";
  const kind = query.get("kind") ?? "";
  const owner = query.get("owner") ?? "";
  const month = query.get("month") ?? "2026-12";
  const period = month === "all" ? "All time" : month === "2026-11" ? "November 2026" : month === "2026-10" ? "October 2026" : "December 2026";
  const changeMonth = (direction: number) => { if (month === "all") return; const [year, number] = month.split("-").map(Number); const next = new Date(Date.UTC(year!, number! - 1 + direction, 1)); set("month", `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`); };
  const closeTransaction = () => { const next = new URLSearchParams(query); next.delete("transaction"); go(`/fincal/transactions${next.size ? `?${next}` : ""}`); };
  const selectedTransaction = [...fixture.transactions, ...novemberTransactions, ...octoberTransactions].find((item) => item.id === (query.get("transaction") ?? "t1")) ?? seedTransactions[0]!;
  const periodTransactions = month === "all" ? [...fixture.transactions, ...novemberTransactions, ...octoberTransactions] : month === "2026-11" ? novemberTransactions : month === "2026-10" ? octoberTransactions : fixture.transactions;
  const shown = (state === "empty" ? [] : periodTransactions).filter((item) => (fixture.person === "all" || item.owner === fixture.person) && `${item.payee} ${item.category} ${item.note ?? ""}`.toLowerCase().includes(text.toLowerCase()) && (!kind || item.kind === kind) && (!owner || item.owner === owner));

  return <>
    <PageHeader title="Transactions" description="Every rupee, entered by you. Search, filter, correct, and export without a bank connection." actions={<Button variant="outline" onClick={() => toast("CSV export prepared in this preview.", "success")}><Download /> Export</Button>} />
    {selected.length ? <FloatingToolbar label={`${selected.length} transactions selected`} summary={`${selected.length} selected`} placement="container"><Button size="sm" variant="ghost">Change category</Button><Button size="sm" variant="ghost">Add tag</Button><Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button></FloatingToolbar> : null}
    {query.has("transaction") ? <TransactionDrawer item={selectedTransaction} close={closeTransaction} edit={() => { const next = new URLSearchParams(query); next.set("dialog", "transaction"); go(`/fincal/transactions?${next}`); }} toast={toast} /> : null}
    <PageState state={state} emptyTitle="No transactions yet" emptyText="Start with an amount and a payee. That is enough for your first entry.">
      <Grid columns="up-to-3" gap="md" className="mb-4">
        <Field label="Search"><Input value={text} onChange={(event) => set("q", event.target.value)} placeholder="Payee, category or note" startIcon={<Search />} /></Field>
        <Field label="Type"><Select value={kind} onValueChange={(value) => set("kind", value)} options={[{ value: "", label: "Income, expenses and transfers" }, { value: "expense", label: "Expenses" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfers" }]} /></Field>
        <Field label="Person"><Select value={owner} onValueChange={(value) => set("owner", value)} options={[{ value: "", label: "Everyone" }, { value: "arjun", label: "Arjun" }, { value: "meera", label: "Meera" }]} /></Field>
      </Grid>
      <Stack direction="row" align="center" justify="between" className="mb-3"><Text type="caption">{shown.length} transactions · {period}</Text><Stack direction="row" align="center" gap="xs"><IconButton label="Previous month" size="sm" onClick={() => changeMonth(-1)}><ChevronLeft /></IconButton><Select className="w-40 shrink-0" aria-label="Transaction period" value={month} onValueChange={(value) => set("month", value)} options={[{ value: "2026-12", label: "December 2026" }, { value: "2026-11", label: "November 2026" }, { value: "2026-10", label: "October 2026" }, { value: "all", label: "All time" }]} /><IconButton label="Next month" size="sm" disabled={month === "2026-12" || month === "all"} onClick={() => changeMonth(1)}><ChevronRight /></IconButton><IconButton label="Calendar period" size="sm"><CalendarDays /></IconButton></Stack></Stack>
      {shown.length ? <Card><CardContent className="p-0"><Table>
        <TableHeader><TableRow><TableHead className="w-10"><Checkbox size="sm" aria-label="Select all transactions" checked={selected.length === shown.length && shown.length > 0} onCheckedChange={(checked) => setSelected(checked ? shown.map((item) => item.id) : [])} /></TableHead><TableHead>Payee</TableHead><TableHead>Date</TableHead><TableHead>Category</TableHead><TableHead>Account</TableHead><TableHead>Person</TableHead><TableHead align="end">Amount</TableHead><TableHead><span className="sr-only">Open</span></TableHead></TableRow></TableHeader>
        <TableBody>{shown.map((item) => <TableRow key={item.id} data-state={selected.includes(item.id) ? "selected" : undefined}>
          <TableCell><Checkbox size="sm" aria-label={`Select ${item.payee}`} checked={selected.includes(item.id)} onCheckedChange={(checked) => setSelected((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /></TableCell>
          <TableCell><button type="button" onClick={() => { const next = new URLSearchParams(query); next.set("transaction", item.id); go(`/fincal/transactions?${next}`); }} className="typ-body text-left underline-offset-4 hover:underline">{item.payee}</button></TableCell>
          <TableCell><Text type="body-muted">{item.date}</Text></TableCell><TableCell><Badge>{item.category}</Badge></TableCell><TableCell>{item.account}</TableCell><TableCell><span title={item.owner === "arjun" ? "Arjun Mehta" : "Meera Mehta"} className="typ-caption inline-flex"><Avatar name={item.owner === "arjun" ? "Arjun Mehta" : "Meera Mehta"} size="sm" /></span></TableCell>
          <TableCell align="end"><Money kind={item.kind} value={item.kind === "expense" ? -item.amount : item.amount} signed={item.kind === "income"} /></TableCell><TableCell><IconButton label={`Open ${item.payee}`} size="sm" onClick={() => { const next = new URLSearchParams(query); next.set("transaction", item.id); go(`/fincal/transactions?${next}`); }}><ChevronRight /></IconButton></TableCell>
        </TableRow>)}</TableBody>
      </Table></CardContent></Card> : <EmptyState title="No transactions match" description="Try a different search or clear the filters." action={<Button variant="outline" onClick={() => go("/fincal/transactions")}>Clear filters</Button>} />}
    </PageState>
  </>;
}

function TransactionDrawer({ item, close, edit, toast }: { item: Transaction; close: () => void; edit: () => void; toast: ScreenProps["toast"] }) {
  const [savedNote, setSavedNote] = useState(item.note ?? "");
  const [note, setNote] = useState(item.note ?? "");
  const [editingNote, setEditingNote] = useState(false);
  const noteEditor = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<AttachmentItem[]>([
    { id: "receipt", kind: "image", name: item.attachment ?? "receipt-dec-15.jpg", size: "842 KB", url: "https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=160&q=80" },
    { id: "upload", kind: "pdf", name: "invoice-dec-15.pdf", size: "1.2 MB", status: "uploading", progress: 45 },
    { id: "failed", kind: "document", name: "delivery-note.docx", size: "340 KB", status: "error" },
  ]);
  useEffect(() => {
    if (!editingNote || note !== savedNote) return;
    const close = (event: PointerEvent) => { if (!noteEditor.current?.contains(event.target as Node)) setEditingNote(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [editingNote, note, savedNote]);
  const metadata: [string, ReactNode][] = [["Amount", <Money kind={item.kind} value={item.kind === "expense" ? -item.amount : item.amount} />], ["Type", <Badge tone={item.kind === "expense" ? "danger" : "success"}>{item.kind}</Badge>], ["Category", item.category], ["Paid from", item.account], ["Payment method", "Credit card"], ["Status", "Cleared"]];
  return <Drawer open onOpenChange={(next) => !next && close()} side="right" showClose={false} title={item.payee} description={`${item.date} at ${item.time} · entered by ${item.owner === "arjun" ? "Arjun" : "Meera"}`} footer={<Text type="micro" className="text-right">Created 15 Dec 2026 at 10:44 · last changed by Arjun</Text>} className="w-[min(28rem,94vw)]">
    <Stack gap="lg">
      <div className="absolute top-5 right-5"><DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Transaction actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end" layer="top"><DropdownMenuItem onClick={edit}><Pencil /> Edit transaction</DropdownMenuItem><DropdownMenuItem onClick={() => toast("Delete confirmation opened in this preview.")} variant="destructive"><Trash2 /> Delete transaction</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
      <div className="grid gap-3 border-y border-outline py-4">
        {metadata.map(([label, value]) => <KVField key={label} name={label} value={value} />)}
        <KVField name="Tags" value={<Stack direction="row" gap="xs" justify="end">{item.tags?.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Stack>} />
      </div>
      <Stack gap="md">
        <Stack direction="row" align="center" justify="between"><Text as="h3" type="body-bold">Custom fields</Text><IconButton label="Add custom field" size="sm"><Plus /></IconButton></Stack>
        <div className="grid gap-3"><KVField name="Order" value="BB-15384291" /><KVField name="Delivery" value="15 Dec 2026 · 12:30–14:30" /><KVField name="Mail" value="View in Engage" href="/engage/conversation/bank-alerts/message/15384291" /><KVField name="Receipt" value="View receipt" href="https://www.bigbasket.com/orders/BB-15384291" /></div>
      </Stack>
<Stack gap="sm" className="mt-6"><Text as="h3" type="body-bold">Note</Text>{editingNote ? <Stack gap="sm" ref={noteEditor}><Textarea aria-label="Transaction note" autoFocus rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note" />{note !== savedNote ? <Stack direction="row" gap="xs" justify="end"><Button size="xs" variant="ghost" onClick={() => { setNote(savedNote); setEditingNote(false); }}>Cancel</Button><Button size="xs" onClick={() => { setSavedNote(note); setEditingNote(false); toast("Note saved in this preview.", "success"); }}>Save</Button></Stack> : null}</Stack> : <button type="button" onClick={() => setEditingNote(true)} className="typ-body rounded-md border border-transparent px-2 py-1.5 text-left outline-none hover:border-outline hover:bg-stone focus-visible:border-ion-deep">{savedNote || "Add a note"}</button>}</Stack>
      <Stack gap="sm" className="mt-2"><Stack direction="row" align="center" justify="between"><Text as="h3" type="body-bold">Attachments</Text><IconButton label="Add attachment" size="sm"><Plus /></IconButton></Stack><Attachments items={files} className="sm:grid-cols-1" onOpen={() => toast("Attachment preview opened in this preview.")} onDownload={() => toast("Attachment download started in this preview.", "success")} onRemove={(id) => setFiles((current) => current.filter((file) => file.id !== id))} onRetry={(id) => setFiles((current) => current.map((file) => file.id === id ? { ...file, status: "uploading", progress: 0 } : file))} /></Stack>
    </Stack>
  </Drawer>;
}
