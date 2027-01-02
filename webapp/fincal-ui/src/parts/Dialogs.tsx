import { Alert, Button, Chip, Drawer, Field, FormDialog, Grid, Input, Select, Stack, Switch, Text, Textarea, useLargeViewport } from "@twodb/blocks";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { messageOf, newId } from "@twodb/app-kit/lib";
import { useFincal } from "../context.tsx";
import { QuickAdd } from "./QuickAdd.tsx";
import { useHost, useRead } from "./data.ts";
import { dayToday, kindName, accountLabel, methodOf, parseMoney } from "../lib/format.ts";
import type { AccountRow, TransactionRow, TransactionFieldRow, TransactionFileRow, TransactionInfo, EnvelopeRow, GoalRow, HoldingRow, LoanRow, RepeatRow, CategoryRow, TradeRow } from "../api/fincal.ts";

export interface DialogsProps { dialog: string | null; id: string | null; close: () => void; toast: (message: string) => void }
export function Dialogs(props: DialogsProps) {
  const { dialog } = props;
  const large = useLargeViewport();
  if (!dialog) return null;
  if (dialog === "transaction" && !props.id && !large) return <QuickAdd close={props.close} toast={props.toast} />;
  if (dialog === "transaction") return <TransactionDialog key={props.id ?? "new"} {...props} />;
  if (dialog === "account") return <AccountDialog {...props} />;
  if (dialog === "reconcile") return <ReconcileDialog {...props} />;
  if (dialog === "budget") return <BudgetDialog {...props} />;
  if (dialog === "envelope") return <EnvelopeDialog {...props} />;
  if (dialog === "move-money") return <MoveMoneyDialog {...props} />;
  if (dialog === "goal" || dialog === "contribution") return <GoalDialog {...props} />;
  if (dialog === "holding") return <HoldingDialog {...props} />;
  if (dialog === "trade") return <TradeDialog {...props} />;
  if (dialog === "value") return <ValueDialog {...props} />;
  if (dialog === "loan" || dialog === "loan-schedule") return <LoanDialog {...props} />;
  if (dialog === "category") return <CategoryDialog {...props} />;
  if (dialog === "repeat") return <RepeatDialog {...props} />;
  return null;
}
function useSave(close: () => void, toast: (message: string) => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  return { busy, error, save: async (run: () => Promise<unknown>, message: string) => { setBusy(true); setError(undefined); try { await run(); toast(message); close(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } } };
}
function Dialog({ close, title, description, submitLabel = "Save", busy, error, save, children, size = "md", disabled = false }: { close: () => void; title: string; description?: string; submitLabel?: string; busy: boolean; error?: string; save: () => void; children: ReactNode; size?: "sm" | "md" | "lg"; disabled?: boolean }) {
  const large = useLargeViewport();
  const form = useId();
  if (large) return <FormDialog open onOpenChange={(open) => !open && close()} title={title} description={description} size={size} submitLabel={submitLabel} busy={busy} submitDisabled={disabled} error={error} onSubmit={save}>{children}</FormDialog>;
  // On a phone the form comes up from below, with its button always in reach.
  return <Drawer open side="bottom" onOpenChange={(open) => !open && close()} title={title} footer={<Stack gap="sm">{error ? <Alert tone="danger" icon>{error}</Alert> : null}<Button type="submit" form={form} size="lg" width="full" disabled={busy || disabled}>{submitLabel}</Button></Stack>}>
    <form id={form} onSubmit={(event) => { event.preventDefault(); save(); }}><Stack gap="md" className="pb-1">{children}</Stack></form>
  </Drawer>;
}
const amount = (value: number | null | undefined) => value === null || value === undefined ? "" : String(value / 100);
const color = "#668b76";
const emptyFilter: import("../api/fincal.ts").Filter = { text: null, accounts: [], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: null, last_day: null, least: null, most: null, without_category: false, field: null, with_files: false };

function TransactionDialog(props: DialogsProps) {
  const { close, id } = props;
  const { item: existing, error: readError } = useTransaction(id);
  const { busy, error } = useSave(close, props.toast);
  if (id && !existing) return <Dialog {...{ close, busy, error }} title="Edit transaction" save={() => {}} disabled><Text type="body-muted">{readError ? "This transaction could not be read. Close and try again." : "Reading this transaction…"}</Text></Dialog>;
  return <TransactionForm key={id ?? "new"} {...props} existing={existing} />;
}
function TransactionForm({ close, toast, id, existing }: DialogsProps & { existing?: TransactionInfo }) {
  const { start, me, phone } = useFincal(); const host = useHost();
  const open = start.accounts.filter((a) => !a.account.archived);
  const mine = open.find((a) => a.account.owner_id === me.user) ?? open[0];
  const [kind, setKind] = useState(existing?.transaction.kind ?? "expense"), [value, setValue] = useState(amount(existing?.transaction.amount)), [payee, setPayee] = useState(existing?.payee ?? "");
  const [account, setAccount] = useState(existing?.transaction.account_id ?? start.preference?.default_account ?? mine?.account.id ?? ""), [to, setTo] = useState(existing?.transaction.to_account_id ?? "");
  const [category, setCategory] = useState(existing?.transaction.category_id ?? ""), [day, setDay] = useState(existing?.transaction.day ?? dayToday()), [note, setNote] = useState(existing?.transaction.note ?? ""), [tags, setTags] = useState(existing?.tags.join(", ") ?? ""), [envelope, setEnvelope] = useState(existing?.transaction.envelope_id ?? "");
  const [fields, setFields] = useState<TransactionFieldRow[]>(existing?.fields ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [removeFiles, setRemoveFiles] = useState<TransactionFileRow[]>([]);
  const { busy, error, save } = useSave(close, toast);
  const parsed = parseMoney(value);
  const submit = () => void save(async () => {
    if (id && !existing) throw new Error("The transaction could not be found. Close and try again.");
    if (!parsed || !account) throw new Error("Enter an amount and choose an account.");
    const now = Date.now(); const transactionId = id ?? newId<"TransactionRow">();
    const previous = existing?.transaction;
    const transaction: TransactionRow = { ...previous, id: transactionId, account_id: account, kind, amount: parsed, day, payee_id: previous?.payee_id ?? null, category_id: category || null, to_account_id: kind === "transfer" ? to || null : null, accepted: kind === "transfer" ? previous?.accepted ?? false : false, envelope_id: envelope || null, loan_id: previous?.loan_id ?? null, holding_id: previous?.holding_id ?? null, note, method: methodOf(kind, start.accounts.find((a) => a.account.id === account)?.account.kind), reference: previous?.reference ?? null, repeat_id: previous?.repeat_id ?? null, created_at: previous?.created_at ?? now, edited_at: now };
    const customFields: TransactionFieldRow[] = fields.filter((f) => f.name.trim() && f.value.trim()).map((f, i) => ({ ...f, transaction_id: transactionId, id: f.id ?? newId<"TransactionFieldRow">(), name: f.name.trim(), value: f.value.trim(), place: String(i) }));
    const saved = await host.call("fincal.transaction.save", { transaction, payee: payee || null, tags: tags.split(",").map((t) => t.trim()).filter(Boolean), fields: customFields });
    for (const file of removeFiles) await host.call("fincal.transaction.attach", { file, remove: true });
    for (const file of files) {
      const fileId = newId<"TransactionFileRow">();
      const storedFile = newId<"File">();
      await host.call("fincal.transaction.attach", { file: { transaction_id: transactionId, id: fileId, name: file.name, kind: file.type || "application/octet-stream", size: file.size, file: storedFile }, remove: false });
      const link = await host.call("kernel.file.upload_link", { table: "fincal__transaction_file", key: [transactionId, fileId], file: storedFile, kind: file.type || "application/octet-stream", size: file.size });
      await host.sendFile(link, file, () => {});
      await host.call("kernel.file.finish", { table: "fincal__transaction_file", key: [transactionId, fileId], file: storedFile });
    }
    return saved;
  }, "Transaction saved.");
  return <Dialog {...{ close, busy, error }} title={id ? "Edit transaction" : "Add transaction"} description="Amount first, then a payee. Everything is stored in integer paise." submitLabel="Save transaction" save={submit} disabled={!parsed || !account || (kind === "transfer" && !to)} size="lg">
    <Stack direction="row" gap="xs">{[{ id: "expense", label: "Expense", icon: <ArrowUpRight /> }, { id: "income", label: "Income", icon: <ArrowDownLeft /> }, { id: "transfer", label: "Transfer", icon: <ArrowLeftRight /> }].map((item) => <Button key={item.id} variant={kind === item.id ? "selectedHighlight" : "outline"} size="sm" onClick={() => setKind(item.id)}>{item.icon}{item.label}</Button>)}</Stack>
    <Grid columns="split" gap="md"><Field label="Amount (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" /></Field><Field label="Payee"><Input value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Who was paid?" /></Field></Grid>
    <Grid columns="split" gap="md"><Field label="From account"><Select value={account} onValueChange={setAccount} options={open.map((a) => ({ value: a.account.id as string, label: accountLabel(a.account) }))} /></Field>{kind === "transfer" ? <Field label="To account"><Select value={to} onValueChange={setTo} options={start.accounts.filter((a) => a.account.id !== account).map((a) => ({ value: a.account.id as string, label: accountLabel(a.account) }))} /></Field> : <Field label="Category"><Select value={category} onValueChange={setCategory} options={[{ value: "", label: "Uncategorised" }, ...start.categories.filter((c) => c.kind === kind && !c.archived).map((c) => ({ value: c.id as string, label: c.name }))]} /></Field>}</Grid>
    <Field label="Date"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
    {start.envelopes.length ? <Field label="Envelope"><Select value={envelope} onValueChange={setEnvelope} options={[{ value: "", label: "No envelope" }, ...start.envelopes.map((e) => ({ value: e.envelope.id as string, label: e.envelope.name }))]} /></Field> : null}
    <Field label="Note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field><Field label="Tags" hint="Comma separated"><Input value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
    <Stack gap="sm"><Text type="body-bold">Custom fields</Text>{fields.map((field, index) => <Grid key={field.id ?? index} columns="split" gap="sm"><Input aria-label="Field name" placeholder="Name" value={field.name} onChange={(e) => setFields((all) => all.map((f, i) => i === index ? { ...f, name: e.target.value } : f))} /><Input aria-label="Field value" placeholder="Value or safe link" value={field.value} onChange={(e) => setFields((all) => all.map((f, i) => i === index ? { ...f, value: e.target.value } : f))} /></Grid>)}<Button type="button" size="sm" variant="outline" onClick={() => setFields((all) => [...all, { transaction_id: id ?? newId<"TransactionRow">(), id: newId<"TransactionFieldRow">(), name: "", value: "", place: String(all.length) }])}>Add field</Button></Stack>
    <Field label="Attachments" hint="On Android these are encrypted and queued when offline."><Stack gap="sm">{existing?.files.map((file) => removeFiles.some((f) => f.id === file.id) ? null : <Stack key={file.id} direction="row" align="center" justify="between"><Text>{file.name}</Text><Button type="button" size="sm" variant="ghost" onClick={() => setRemoveFiles((all) => [...all, file])}>Remove</Button></Stack>)}<Input type="file" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />{phone ? <Field label="Take a receipt photo"><Input type="file" accept="image/*" capture="environment" aria-label="Take a receipt photo" onChange={(e) => setFiles((all) => [...all, ...Array.from(e.target.files ?? [])])} /></Field> : null}</Stack></Field>
  </Dialog>;
}


/** Load the selected record by following the public API's cursors, not only the current month's page. */
function useTransaction(id: string | null) {
  const host = useHost();
  const [state, setState] = useState<{ item?: TransactionInfo; error?: unknown }>({});
  useEffect(() => {
    if (!id) return;
    let live = true;
    setState({});
    void (async () => {
      let after: string | null = null;
      try {
        do {
          const page: import("../api/fincal.ts").TransactionPage = await host.call("fincal.transaction.list", { filter: emptyFilter, after, count: 500 });
          const item: TransactionInfo | undefined = page.transactions.find((item) => item.transaction.id === id);
          if (item || !page.next) { if (live) setState({ item }); return; }
          after = page.next;
        } while (live);
      } catch (error) { if (live) setState({ error }); }
    })();
    return () => { live = false; };
  }, [host, id]);
  return { item: state.item, loading: !!id && !state.item && !state.error, error: state.error };
}

function AccountDialog({ close, toast, id }: DialogsProps) {
  const { start, me } = useFincal(); const host = useHost(); const existing = start.accounts.find((a) => a.account.id === id)?.account;
  const [name, setName] = useState(existing?.name ?? ""), [kind, setKind] = useState(existing?.kind ?? "bank"), [institution, setInstitution] = useState(existing?.institution ?? ""), [opening, setOpening] = useState(amount(existing?.opening) || "0"), [limit, setLimit] = useState(amount(existing?.credit_limit)), [due, setDue] = useState(String(existing?.due_day ?? 10));
  const { busy, error, save } = useSave(close, toast);
  const submit = () => void save(() => { const row: AccountRow = { id: existing?.id ?? newId<"AccountRow">(), owner_id: existing?.owner_id ?? me.user, holder: existing?.holder ?? null, name, kind, institution, color: existing?.color ?? color, opening: parseMoney(opening) ?? 0, opened_on: existing?.opened_on ?? dayToday(), credit_limit: kind === "card" ? parseMoney(limit) : null, statement_day: kind === "card" ? existing?.statement_day ?? 1 : null, due_day: kind === "card" ? Number(due) : null, in_net_worth: existing?.in_net_worth ?? true, place: existing?.place ?? Date.now().toString(36), archived: existing?.archived ?? false }; return host.call("fincal.account.save", { account: row }); }, "Account saved.");
  return <Dialog {...{ close, busy, error }} title={existing ? "Edit account" : "Add an account"} description="A manually maintained balance; no bank login or statement import." submitLabel="Save account" save={submit} disabled={!name.trim()}><Grid columns="split" gap="md"><Field label="Account name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Type"><Select value={kind} onValueChange={setKind} options={["bank", "card", "cash", "wallet", "other"].map((v) => ({ value: v, label: kindName(v) }))} /></Field></Grid><Field label="Institution"><Input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field><Grid columns="split" gap="md"><Field label="Opening balance (₹)"><Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} /></Field>{kind === "card" ? <><Field label="Credit limit (₹)"><Input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field><Field label="Payment due day"><Input type="number" min={1} max={31} value={due} onChange={(e) => setDue(e.target.value)} /></Field></> : null}</Grid></Dialog>;
}
function ReconcileDialog({ close, toast, id }: DialogsProps) {
  const { start } = useFincal(); const host = useHost(); const account = start.accounts.find((a) => a.account.id === id)?.account;
  const [balance, setBalance] = useState(""), [day, setDay] = useState(dayToday()), [correct, setCorrect] = useState(false), [comparison, setComparison] = useState<import("../api/fincal.ts").Comparison | null>(null);
  const { busy, error, save } = useSave(close, toast);
  const compare = async () => { if (!account || parseMoney(balance) === null) return; setComparison(await host.call("fincal.account.compare", { id: account.id, day, balance: parseMoney(balance)! })); };
  const submit = () => void save(() => { if (!account) throw new Error("Choose an account."); const parsed = parseMoney(balance) ?? 0; return host.call("fincal.account.reconcile", { reconciliation: { account_id: account.id, day, balance: parsed, difference: comparison?.difference ?? 0 }, correct }); }, "Reconciliation saved.");
  return <Dialog {...{ close, busy, error }} title="Reconcile account" description="Enter the balance your bank shows at the end of the day. Fincal suggests causes but never changes transactions by itself." submitLabel="Save reconciliation" save={submit} disabled={!account || parseMoney(balance) === null}><Field label="Account"><Input value={account?.name ?? ""} readOnly /></Field><Grid columns="split" gap="md"><Field label="Bank balance (₹)"><Input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} /></Field><Field label="At end of day"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field></Grid><Button type="button" variant="outline" onClick={() => void compare()}>Compare without saving</Button>{comparison ? <Alert tone={comparison.difference ? "warning" : "success"} title={comparison.difference ? `Difference: ${comparison.difference / 100} rupees` : "The balances agree"}>{comparison.causes.length ? `${comparison.causes.length} likely causes found. Review them before making a correction.` : "No likely causes found."}</Alert> : null}<Stack direction="row" justify="between" align="center"><Text>Add a transaction for the remaining difference</Text><Switch checked={correct} onCheckedChange={setCorrect} /></Stack></Dialog>;
}


function BudgetDialog({ close, toast, id }: DialogsProps) {
  const { start, month } = useFincal(); const host = useHost(); const [category, setCategory] = useState(id ?? start.categories.find((c) => c.kind === "expense")?.id ?? ""), [value, setValue] = useState("");
  const { busy, error, save } = useSave(close, toast);
  return <Dialog {...{ close, busy, error }} title="Household monthly budget" description="A limit for one category, starting this month. Zero ends the budget." save={() => void save(() => host.call("fincal.budget.set", { who: "Household", category, since: month, amount: parseMoney(value) ?? 0 }), "Budget saved.")} disabled={!category || parseMoney(value) === null}><Field label="Category"><Select value={category} onValueChange={setCategory} options={start.categories.filter((c) => c.kind === "expense").map((c) => ({ value: c.id as string, label: c.name }))} /></Field><Field label="Monthly limit (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Alert tone="info">You will be notified at 80% and 100%. The budget starts again next month.</Alert></Dialog>;
}
function EnvelopeDialog({ close, toast, id }: DialogsProps) {
  const { start, me, nameOf } = useFincal(); const host = useHost(); const existing = start.envelopes.find((e) => e.envelope.id === id)?.envelope;
  const [name, setName] = useState(existing?.name ?? ""), [owner, setOwner] = useState(existing?.owner_id ?? "all"), [target, setTarget] = useState(amount(existing?.target)), [monthly, setMonthly] = useState(amount(existing?.monthly) || "0");
  const { busy, error, save } = useSave(close, toast);
  const submit = () => void save(() => { const row: EnvelopeRow = { id: existing?.id ?? newId<"EnvelopeRow">(), owner_id: owner === "all" ? null : owner, name, color: existing?.color ?? color, target: parseMoney(target), monthly: parseMoney(monthly), place: existing?.place ?? Date.now().toString(36), archived: existing?.archived ?? false }; return host.call("fincal.envelope.save", { envelope: row }); }, "Envelope saved.");
  return <Dialog {...{ close, busy, error }} title={existing ? "Edit envelope" : "New envelope"} description="Set money aside. Whatever remains carries into next month." save={submit} disabled={!name.trim()}><Field label="Envelope name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Owner"><Select value={owner} onValueChange={setOwner} options={[{ value: "all", label: "Household" }, { value: me.user as string, label: "Mine" }, ...(existing?.owner_id && existing.owner_id !== me.user ? [{ value: existing.owner_id as string, label: nameOf(existing.owner_id) }] : [])]} /></Field><Grid columns="split" gap="md"><Field label="Target (₹, optional)"><Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field><Field label="Monthly top-up (₹)"><Input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field></Grid></Dialog>;
}
function MoveMoneyDialog({ close, toast, id }: DialogsProps) {
  const { start } = useFincal(); const host = useHost(); const [from, setFrom] = useState(id ?? start.envelopes[0]?.envelope.id ?? ""), [to, setTo] = useState(start.envelopes.find((e) => e.envelope.id !== id)?.envelope.id ?? ""), [value, setValue] = useState(""), [day, setDay] = useState(dayToday());
  const { busy, error, save } = useSave(close, toast);
  return <Dialog {...{ close, busy, error }} title="Move money between envelopes" description="This changes what money is reserved for, not your net worth." submitLabel="Move money" save={() => void save(() => host.call("fincal.envelope.put", { id: from, amount: parseMoney(value) ?? 0, day, note: "Moved between envelopes", to: to || null }), "Money moved.")} disabled={!from || !to || from === to || !parseMoney(value)}><Field label="From"><Select value={from} onValueChange={setFrom} options={start.envelopes.map((e) => ({ value: e.envelope.id as string, label: `${e.envelope.name} · ${e.left / 100} available` }))} /></Field><Field label="To"><Select value={to} onValueChange={setTo} options={start.envelopes.filter((e) => e.envelope.id !== from).map((e) => ({ value: e.envelope.id as string, label: e.envelope.name }))} /></Field><Grid columns="split" gap="md"><Field label="Amount (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Date"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field></Grid></Dialog>;
}
function GoalDialog(props: DialogsProps) {
  const query = useRead("planning", "fincal.goal.list", { archived: false }, props.dialog === "goal" && !!props.id);
  const existing = query.data?.find((row) => row.goal.id === props.id)?.goal;
  if (props.dialog === "goal" && props.id && !existing) return <Dialog close={props.close} title="Edit goal" busy={false} error={query.error ? "This goal could not be read." : undefined} save={() => {}} disabled><Text type="body-muted">Reading this goal…</Text></Dialog>;
  return <GoalForm {...props} existing={existing} />;
}
function GoalForm({ close, toast, id, dialog, existing }: DialogsProps & { existing?: GoalRow }) {
  const { me, nameOf } = useFincal(); const host = useHost(); const [name, setName] = useState(existing?.name ?? ""), [owner, setOwner] = useState(existing?.owner_id ?? "all"), [target, setTarget] = useState(amount(existing?.target)), [due, setDue] = useState(existing?.due_on ?? ""), [value, setValue] = useState(""), [note, setNote] = useState(existing?.note ?? "");
  const { busy, error, save } = useSave(close, toast);
  if (dialog === "contribution") return <Dialog {...{ close, busy, error }} title="Add a goal contribution" description="Record money put toward this goal. Linked investments count separately." submitLabel="Add contribution" save={() => void save(() => { if (!id) throw new Error("Choose a goal."); return host.call("fincal.goal.put", { entry: { goal_id: id, id: newId<"GoalEntryRow">(), day: dayToday(), amount: parseMoney(value) ?? 0, note, by_user: me.user }, remove: false }); }, "Contribution added.")} disabled={!id || !parseMoney(value)}><Field label="Amount (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field></Dialog>;
  return <Dialog {...{ close, busy, error }} title={id ? "Edit goal" : "New goal"} description="A target, a date and a pace you can see." save={() => void save(() => { const row: GoalRow = { id: id ?? newId<"GoalRow">(), owner_id: owner === "all" ? null : owner, name, color, target: parseMoney(target) ?? 0, due_on: due || null, note, place: existing?.place ?? Date.now().toString(36), archived: existing?.archived ?? false }; return host.call("fincal.goal.save", { goal: row }); }, "Goal saved.")} disabled={!name || !parseMoney(target)}><Field label="Goal name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Owner"><Select value={owner} onValueChange={setOwner} options={[{ value: "all", label: "Household" }, { value: me.user as string, label: "Mine" }, ...(existing?.owner_id && existing.owner_id !== me.user ? [{ value: existing.owner_id as string, label: nameOf(existing.owner_id) }] : [])]} /></Field><Grid columns="split" gap="md"><Field label="Target amount (₹)"><Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field><Field label="Target date"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field></Grid><Field label="Note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field></Dialog>;
}
function HoldingDialog(props: DialogsProps) {
  const query = useRead("wealth", "fincal.holding.get", { id: props.id! }, !!props.id);
  if (props.id && !query.data) return <Dialog close={props.close} title="Edit investment" busy={false} error={query.error ? "This investment could not be read." : undefined} save={() => {}} disabled><Text type="body-muted">Reading this investment…</Text></Dialog>;
  return <HoldingForm {...props} existing={query.data?.info.holding} linkedInstrument={query.data?.info.instrument ?? null} />;
}
function HoldingForm({ close, toast, id, existing, linkedInstrument }: DialogsProps & { existing?: HoldingRow; linkedInstrument?: import("../api/fincal.ts").InstrumentRow | null }) {
  const { me, host } = useFincal();
  const [name, setName] = useState(existing?.name ?? ""), [kind, setKind] = useState(existing?.kind ?? "stock"), [institution, setInstitution] = useState(existing?.institution ?? ""), [retirement, setRetirement] = useState(existing?.retirement ?? false);
  const [instrument, setInstrument] = useState<import("../api/fincal.ts").InstrumentRow | null>(linkedInstrument ?? null), [instrumentText, setInstrumentText] = useState("");
  const instruments = useRead("wealth", "fincal.instrument.search", { text: instrumentText, kind: null }, instrumentText.trim().length >= 2);
  const [depositAmount, setDepositAmount] = useState(amount(existing?.deposit?.amount)), [rate, setRate] = useState(String((existing?.deposit?.rate ?? 700) / 100)), [times, setTimes] = useState(existing?.deposit?.times ?? 4), [starts, setStarts] = useState(existing?.deposit?.starts_on ?? dayToday()), [ends, setEnds] = useState(existing?.deposit?.ends_on ?? "");
  const { busy, error, save } = useSave(close, toast);
  const deposit = ["fd", "rd"].includes(kind);
  const submit = () => void save(() => { const row: HoldingRow = { id: id ?? newId<"HoldingRow">(), owner_id: existing?.owner_id ?? me.user, kind, name, institution, instrument_id: instrument?.id ?? existing?.instrument_id ?? null, deposit: deposit ? { amount: parseMoney(depositAmount) ?? 0, rate: Math.round(Number(rate) * 100), times, starts_on: starts, ends_on: ends } : null, goal_id: null, retirement, note: "", place: Date.now().toString(36), archived: false }; return host.call("fincal.holding.save", { holding: { ...row, goal_id: existing?.goal_id ?? null, note: existing?.note ?? "", place: existing?.place ?? row.place, archived: existing?.archived ?? false } }); }, "Investment saved.");
  const linkInstrument = async (row: import("../api/fincal.ts").InstrumentRow) => {
    const added = await host.call("fincal.instrument.add", { source: row.source, code: row.code });
    setInstrument(added); setName((current) => current || added.name); setInstrumentText("");
  };
  return <Dialog {...{ close, busy, error }} title={id ? "Edit investment" : "Add investment"} description="Track an investment held elsewhere. Fincal never places a trade." save={submit} disabled={!name || deposit && (!parseMoney(depositAmount) || !ends)} size="lg"><Grid columns="split" gap="md"><Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Kind"><Select value={kind} onValueChange={setKind} options={["stock", "etf", "fund", "bond", "gold", "silver", "platinum", "fd", "rd", "ppf", "epf", "nps", "crypto", "property", "other"].map((v) => ({ value: v, label: kindName(v) }))} /></Field></Grid><Field label="Institution"><Input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field>{["stock", "etf", "fund", "bond", "nps"].includes(kind) ? <Stack gap="sm"><Field label="Market instrument" hint="Search NSE, BSE, AMFI or NPS. Requires the server; manual holdings work offline."><Input value={instrumentText} onChange={(e) => setInstrumentText(e.target.value)} placeholder="Name, symbol or ISIN" /></Field>{instrument ? <Chip readOnly>{instrument.source.toUpperCase()} · {instrument.code} · {instrument.name}</Chip> : null}{instrumentText.length >= 2 ? <Stack gap="xs">{(instruments.data ?? []).slice(0, 8).map((row) => <Button key={`${row.source}/${row.code}`} type="button" size="sm" variant="outline" onClick={() => void linkInstrument(row)}>{row.source.toUpperCase()} · {row.code} · {row.name}</Button>)}</Stack> : null}</Stack> : null}{deposit ? <><Grid columns="split" gap="md"><Field label={kind === "fd" ? "Deposit amount (₹)" : "Monthly deposit (₹)"}><Input inputMode="decimal" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} /></Field><Field label="Interest (% yearly)"><Input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field><Field label="Starts"><Input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} /></Field><Field label="Matures"><Input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} /></Field></Grid><Field label="Compounding"><Select value={String(times)} onValueChange={(v) => setTimes(Number(v))} options={[0, 1, 2, 4, 12].map((v) => ({ value: String(v), label: v ? `${v} times a year` : "Interest paid out" }))} /></Field></> : null}<Stack direction="row" justify="between"><Text>Count this as retirement savings</Text><Switch checked={retirement} onCheckedChange={setRetirement} /></Stack></Dialog>;
}
function TradeDialog({ close, toast, id }: DialogsProps) {
  const { start, who } = useFincal(); const host = useHost(); const [holding, setHolding] = useState(id ?? ""), [kind, setKind] = useState("buy"), [units, setUnits] = useState(""), [unitPrice, setUnitPrice] = useState(""), [value, setValue] = useState(""), [fees, setFees] = useState("0"), [day, setDay] = useState(dayToday()), [account, setAccount] = useState("");
  const holdings = useRead("wealth", "fincal.holding.list", { who, archived: false });
  const { busy, error, save } = useSave(close, toast);
  const submit = () => void save(() => { if (!holding) throw new Error("Choose an investment."); const row: TradeRow = { holding_id: holding, id: newId<"TradeRow">(), day, kind, quantity: Math.round(Number(units || 0) * 100_000_000), price: Math.round(Number(unitPrice || 0) * 10000), amount: parseMoney(value) ?? 0, fees: parseMoney(fees) ?? 0, note: "" }; return host.call("fincal.holding.trade", { trade: row, account: account || null, remove: false }); }, "Investment activity saved.");
  return <Dialog {...{ close, busy, error }} title="Record investment activity" description="Record what happened elsewhere; Fincal never places a trade." save={submit} disabled={!holding}><Field label="Holding"><Select value={holding} onValueChange={setHolding} options={(holdings.data ?? []).map((h) => ({ value: h.holding.id as string, label: `${h.holding.name} · ${kindName(h.holding.kind)}` }))} /></Field><Field label="Activity"><Select value={kind} onValueChange={setKind} options={["buy", "sell", "bonus", "split", "dividend", "payment", "withdrawal", "interest"].map((v) => ({ value: v, label: kindName(v) }))} /></Field><Grid columns="split" gap="md"><Field label="Units"><Input inputMode="decimal" value={units} onChange={(e) => setUnits(e.target.value)} /></Field><Field label="Price per unit (₹)"><Input inputMode="decimal" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} /></Field><Field label="Cash amount (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Fees (₹)"><Input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} /></Field></Grid><Field label="Date"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field><Field label="Also record in account"><Select value={account} onValueChange={setAccount} options={[{ value: "", label: "Do not add an account transaction" }, ...start.accounts.map((a) => ({ value: a.account.id as string, label: accountLabel(a.account) }))]} /></Field></Dialog>;
}
function ValueDialog({ close, toast, id }: DialogsProps) {
  const host = useHost(); const [value, setValue] = useState(""), [day, setDay] = useState(dayToday()); const { busy, error, save } = useSave(close, toast);
  return <Dialog {...{ close, busy, error }} title="Update manual value" description="For property, metals, PPF and other manually valued holdings." save={() => void save(() => { if (!id) throw new Error("Choose a holding."); return host.call("fincal.holding.set_values", { values: [{ holding_id: id, day, value: parseMoney(value) ?? 0 }] }); }, "Value updated.")} disabled={!id || !parseMoney(value)}><Field label="Current value (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Valuation day"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field></Dialog>;
}

function LoanDialog(props: DialogsProps) {
  const query = useRead("wealth", "fincal.loan.list", { who: "Household" }, !!props.id);
  const existing = query.data?.find((row) => row.loan.id === props.id)?.loan;
  if (props.id && !existing) return <Dialog close={props.close} title="Edit loan" busy={false} error={query.error ? "This loan could not be read." : undefined} save={() => {}} disabled><Text type="body-muted">Reading this loan…</Text></Dialog>;
  return <LoanForm {...props} existing={existing} />;
}
function LoanForm({ close, toast, id, existing }: DialogsProps & { existing?: LoanRow }) {
  const { me, start } = useFincal(); const host = useHost();
  const [name, setName] = useState(existing?.name ?? ""), [kind, setKind] = useState(existing?.kind ?? "home"), [lender, setLender] = useState(existing?.lender ?? ""), [principal, setPrincipal] = useState(amount(existing?.amount)), [balance, setBalance] = useState(amount(existing?.balance)), [rate, setRate] = useState(String((existing?.rate ?? 850) / 100)), [emi, setEmi] = useState(amount(existing?.emi)), [due, setDue] = useState(existing?.due_day ?? 5), [ends, setEnds] = useState(existing?.ends_on ?? ""), [account, setAccount] = useState("");
  const { busy, error, save } = useSave(close, toast);
  const submit = () => void save(() => { const row: LoanRow = { id: id ?? newId<"LoanRow">(), owner_id: existing?.owner_id ?? me.user, name, kind, lender, amount: parseMoney(principal) ?? 0, balance: parseMoney(balance) ?? 0, balance_on: existing?.balance_on ?? dayToday(), rate: Math.round(Number(rate) * 100), emi: parseMoney(emi) ?? 0, due_day: due, ends_on: ends || null, note: existing?.note ?? "", archived: existing?.archived ?? false }; return host.call("fincal.loan.save", { loan: row, pay_from: account || null }); }, "Loan saved.");
  return <Dialog {...{ close, busy, error }} title={id ? "Edit loan" : "Add a loan"} description="Outstanding principal, interest and payments together show the real cost." save={submit} disabled={!name || !parseMoney(principal) || !parseMoney(balance)} size="lg"><Grid columns="split" gap="md"><Field label="Loan name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Kind"><Select value={kind} onValueChange={setKind} options={["home", "car", "education", "personal", "gold", "person", "other"].map((v) => ({ value: v, label: kindName(v) }))} /></Field></Grid><Field label="Lender"><Input value={lender} onChange={(e) => setLender(e.target.value)} /></Field><Grid columns="split" gap="md"><Field label="Original principal (₹)"><Input inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value)} /></Field><Field label="Current balance (₹)"><Input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} /></Field><Field label="Interest rate (% yearly)"><Input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field><Field label="Monthly EMI (₹)"><Input inputMode="decimal" value={emi} onChange={(e) => setEmi(e.target.value)} /></Field><Field label="Payment day"><Input type="number" min={1} max={31} value={due} onChange={(e) => setDue(Number(e.target.value))} /></Field><Field label="Expected end date"><Input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} /></Field></Grid><Field label="Suggest EMI from account"><Select value={account} onValueChange={setAccount} options={[{ value: "", label: "No repeating reminder" }, ...start.accounts.map((a) => ({ value: a.account.id as string, label: accountLabel(a.account) }))]} /></Field></Dialog>;
}
function CategoryDialog({ close, toast, id }: DialogsProps) {
  const { start } = useFincal(); const host = useHost(); const existing = start.categories.find((c) => c.id === id); const [name, setName] = useState(existing?.name ?? ""), [kind, setKind] = useState(existing?.kind ?? "expense");
  const { busy, error, save } = useSave(close, toast);
  return <Dialog {...{ close, busy, error }} title={existing ? "Edit category" : "New category"} description="A shared household list for income and expenses." save={() => void save(() => { const row: CategoryRow = { id: existing?.id ?? newId<"CategoryRow">(), name, kind, inside: existing?.inside ?? null, color: existing?.color ?? color, place: existing?.place ?? Date.now().toString(36), archived: existing?.archived ?? false }; return host.call("fincal.category.save", { category: row }); }, "Category saved.")} disabled={!name.trim()}><Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Kind"><Select value={kind} onValueChange={setKind} options={["expense", "income"].map((v) => ({ value: v, label: kindName(v) }))} /></Field></Dialog>;
}
function RepeatDialog(props: DialogsProps) {
  const query = useRead("settings", "fincal.repeat.list", {}, !!props.id);
  const existing = query.data?.find((row) => row.repeat.id === props.id)?.repeat;
  if (props.id && !existing) return <Dialog close={props.close} title="Edit repeating transaction" busy={false} error={query.error ? "This repeating transaction could not be read." : undefined} save={() => {}} disabled><Text type="body-muted">Reading this repeating transaction…</Text></Dialog>;
  return <RepeatForm {...props} existing={existing} />;
}
function RepeatForm({ close, toast, id, existing }: DialogsProps & { existing?: RepeatRow }) {
  const { start, me } = useFincal(); const host = useHost();
  const [name, setName] = useState(existing?.name ?? ""), [account, setAccount] = useState(existing?.account_id ?? (start.accounts.find((a) => a.account.owner_id === me.user) ?? start.accounts[0])?.account.id ?? ""), [kind, setKind] = useState(existing?.kind ?? "expense"), [value, setValue] = useState(amount(existing?.amount)), [category, setCategory] = useState(existing?.category_id ?? ""), [frequency, setFrequency] = useState(existing?.repeats.match(/FREQ=(\w+)/)?.[1] ?? "MONTHLY"), [starts, setStarts] = useState(existing?.starts_on ?? dayToday()), [automatic, setAutomatic] = useState(existing?.automatic ?? false), [paused, setPaused] = useState(existing?.paused ?? false);
  const { busy, error, save } = useSave(close, toast);
  const submit = () => void save(() => { const dayNumber = Number(starts.slice(8, 10)); const row: RepeatRow = { id: id ?? newId<"RepeatRow">(), account_id: account, name, kind, amount: parseMoney(value) ?? 0, payee_id: existing?.payee_id ?? null, category_id: category || null, to_account_id: existing?.to_account_id ?? null, envelope_id: existing?.envelope_id ?? null, loan_id: existing?.loan_id ?? null, holding_id: existing?.holding_id ?? null, method: existing?.method ?? "debit", repeats: `FREQ=${frequency}${frequency === "MONTHLY" ? `;BYMONTHDAY=${dayNumber}` : ""}`, starts_on: starts, ends_on: existing?.ends_on ?? null, automatic, paused }; return host.call("fincal.repeat.save", { repeat: row }); }, "Repeating transaction saved.");
  return <Dialog {...{ close, busy, error }} title={id ? "Edit repeating transaction" : "New repeating transaction"} description="Rent, salary, subscriptions, EMI and SIPs. Suggestions never duplicate an existing payment." save={submit} disabled={!name || !account || !parseMoney(value)}><Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Grid columns="split" gap="md"><Field label="Account"><Select value={account} onValueChange={setAccount} options={start.accounts.map((a) => ({ value: a.account.id as string, label: accountLabel(a.account) }))} /></Field><Field label="Kind"><Select value={kind} onValueChange={setKind} options={["expense", "income", "transfer"].map((v) => ({ value: v, label: kindName(v) }))} /></Field><Field label="Amount (₹)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Category"><Select value={category} onValueChange={setCategory} options={[{ value: "", label: "Uncategorised" }, ...start.categories.filter((c) => c.kind === kind).map((c) => ({ value: c.id as string, label: c.name }))]} /></Field><Field label="Frequency"><Select value={frequency} onValueChange={setFrequency} options={["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].map((v) => ({ value: v, label: kindName(v) }))} /></Field><Field label="Starts on"><Input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} /></Field></Grid><Stack direction="row" justify="between"><Text>Add automatically instead of asking in Review</Text><Switch checked={automatic} onCheckedChange={setAutomatic} /></Stack><Stack direction="row" justify="between"><Text>Paused</Text><Switch checked={paused} onCheckedChange={setPaused} /></Stack></Dialog>;
}
