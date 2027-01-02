import { Alert, Button, Drawer, Field, Input, Stack, Text } from "@twodb/blocks";
import { NumPad } from "@twodb/blocks/elements";
import { ArrowDownLeft, ArrowLeft, ArrowLeftRight, ArrowUpRight, Check, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { messageOf, newId } from "@twodb/app-kit/lib";
import { useFincal } from "../context.tsx";
import { useSteps } from "./close.ts";
import { useHost, useRead } from "./data.ts";
import { accountLabel, kindName, methodOf, money, parseMoney } from "../lib/format.ts";
import type { CategoryRow, TransactionRow } from "../api/fincal.ts";

type Step = "amount" | "kind" | "account" | "date" | "payee" | "category";

const kinds = [
  { id: "expense", icon: <ArrowUpRight /> },
  { id: "income", icon: <ArrowDownLeft /> },
  { id: "transfer", icon: <ArrowLeftRight /> },
];
/** The day in the phone's own time zone, `days` back. */
const localDay = (days = 0) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function Choice({ chosen, icon, onClick, children }: { chosen: boolean; icon?: ReactNode; onClick: () => void; children: ReactNode }) {
  return <Button width="full" size="lg" variant={chosen ? "selectedHighlight" : "outline"} aria-pressed={chosen} onClick={onClick}>{icon}{children}</Button>;
}

/** A new transaction on a phone, one question at a time. Everything else is added later by editing it. */
export function QuickAdd({ close, toast }: { close: () => void; toast: (message: string) => void }) {
  const { start, me } = useFincal(); const host = useHost();
  const accounts = start.accounts.filter((a) => !a.account.archived);
  const { at: taken, next, previous } = useSteps();
  const [value, setValue] = useState(""), [kind, setKind] = useState("expense");
  const [account, setAccount] = useState(() => (accounts.find((a) => a.account.id === start.preference?.default_account) ?? accounts.find((a) => a.account.owner_id === me.user) ?? accounts[0])?.account.id ?? "");
  const [to, setTo] = useState(""), [day, setDay] = useState(localDay()), [category, setCategory] = useState("");
  const [payee, setPayee] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  // A category made here is listed at once, before the start data has been read again.
  const [name, setName] = useState(""), [added, setAdded] = useState<CategoryRow[]>([]);
  const categories = [...start.categories, ...added.filter((a) => !start.categories.some((c) => c.id === a.id))].filter((c) => c.kind === kind && !c.archived);
  const parsed = parseMoney(value.replace(/\.$/, ""));
  const transfer = kind === "transfer";
  // A transfer is between one's own places: no payee and no category. The payee comes first of the two, as it can choose the category.
  const steps: Step[] = transfer ? ["amount", "kind", "account", "date"] : ["amount", "kind", "account", "date", "payee", "category"];
  const at = Math.min(taken, steps.length - 1);
  const step = steps[at]!;
  const payees = useRead("settings", "fincal.payee.suggest", { text: payee }, step === "payee");
  const last = at === steps.length - 1;
  const ready = { amount: !!parsed, kind: true, account: !!account && (!transfer || (!!to && to !== account)), date: !!day, payee: true, category: true }[step];

  const save = async () => {
    if (!parsed || !account) return;
    setBusy(true); setError(undefined);
    try {
      const now = Date.now();
      const transaction: TransactionRow = { id: newId<"TransactionRow">(), account_id: account, kind, amount: parsed, day, payee_id: null, category_id: transfer ? null : category || null, to_account_id: transfer ? to : null, accepted: false, envelope_id: null, loan_id: null, holding_id: null, note: "", method: methodOf(kind, accounts.find((a) => a.account.id === account)?.account.kind), reference: null, repeat_id: null, created_at: now, edited_at: now };
      await host.call("fincal.transaction.save", { transaction, payee: transfer ? null : payee.trim() || null, tags: [], fields: [] });
      toast("Transaction saved.");
      close();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };

  const addCategory = async () => {
    const wanted = name.trim();
    if (!wanted || busy) return;
    // One of the same name is chosen instead of making a second.
    const same = categories.find((c) => c.name.toLowerCase() === wanted.toLowerCase());
    if (same) { setCategory(same.id); setName(""); return; }
    setBusy(true); setError(undefined);
    try {
      const row: CategoryRow = { id: newId<"CategoryRow">(), name: wanted, kind, inside: null, color: "#668b76", place: Date.now().toString(36), archived: false };
      await host.call("fincal.category.save", { category: row });
      setAdded((all) => [...all, row]);
      setCategory(row.id);
      setName("");
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };

  const accountChoices = (chosen: string, choose: (id: string) => void, except?: string) => <Stack gap="sm">{accounts.filter((a) => a.account.id !== except).map((a) => <Choice key={a.account.id} chosen={chosen === a.account.id} onClick={() => choose(a.account.id)}>{accountLabel(a.account)}</Choice>)}</Stack>;
  const titles: Record<Step, string> = { amount: "Amount", kind: "What was it?", account: transfer ? "Which accounts?" : "Which account?", date: "When?", payee: "Payee", category: "Category" };

  return <Drawer open side="bottom" onOpenChange={(open) => !open && close()} title={titles[step]} description={`${parsed && step !== "amount" ? `${money(parsed)} · ` : ""}Step ${at + 1} of ${steps.length}`}
    footer={<Stack gap="sm">
      {error ? <Alert tone="danger" icon>{error}</Alert> : null}
      <Stack direction="row" gap="sm">
        {at > 0 ? <Button variant="outline" size="lg" disabled={busy} onClick={previous}><ArrowLeft /> Back</Button> : null}
        <Button width="full" size="lg" disabled={!ready || busy} onClick={() => last ? void save() : next()}>{last ? <><Check /> Done</> : "Next"}</Button>
      </Stack>
    </Stack>}>
    {step === "amount" ? <NumPad className="mx-auto border-0 bg-transparent p-0 shadow-none [&>p:first-child]:sr-only" value={value} onValueChange={setValue} max={999_999_999} balance={null} presets={[]} /> : null}
    {step === "kind" ? <Stack gap="sm">{kinds.map((item) => <Choice key={item.id} icon={item.icon} chosen={kind === item.id} onClick={() => { setKind(item.id); setCategory(""); next(); }}>{kindName(item.id)}</Choice>)}</Stack> : null}
    {step === "account" ? !accounts.length ? <Text type="body-muted">Add an account first, on the Accounts page.</Text> : transfer ? <Stack gap="lg">
      <Stack gap="sm"><Text type="body-bold">From</Text>{accountChoices(account, (id) => { setAccount(id); if (id === to) setTo(""); })}</Stack>
      <Stack gap="sm"><Text type="body-bold">To</Text>{accountChoices(to, setTo, account)}</Stack>
    </Stack> : accountChoices(account, (id) => { setAccount(id); next(); }) : null}
    {step === "date" ? <Stack gap="sm">
      {[{ label: "Today", value: localDay() }, { label: "Yesterday", value: localDay(1) }].map((item) => <Choice key={item.label} chosen={day === item.value} onClick={() => setDay(item.value)}>{item.label}</Choice>)}
      <Field label="Another day"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
    </Stack> : null}
    {step === "payee" ? <Stack gap="sm">
      <form onSubmit={(e) => { e.preventDefault(); next(); }}>
        <Input aria-label="Payee" placeholder={kind === "income" ? "Who paid? (optional)" : "Who was paid? (optional)"} value={payee} onChange={(e) => setPayee(e.target.value)} maxLength={200} />
      </form>
      {(payees.data ?? []).slice(0, 8).map((found) => <Choice key={found.id} chosen={payee === found.name} onClick={() => {
        setPayee(found.name);
        // The payee's usual category, if it fits what is being added.
        if (categories.some((c) => c.id === found.category_id)) setCategory(found.category_id!);
        next();
      }}>{found.name}</Choice>)}
    </Stack> : null}
    {step === "category" ? <Stack gap="sm">
      <form onSubmit={(e) => { e.preventDefault(); void addCategory(); }}>
        <Stack direction="row" gap="sm"><Input aria-label="New category" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" variant="outline" disabled={!name.trim() || busy}><Plus /> Add</Button></Stack>
      </form>
      {[{ id: "", name: "Uncategorised" }, ...categories].map((c) => <Choice key={c.id} chosen={category === c.id} onClick={() => setCategory(c.id)}>{c.name}</Choice>)}
    </Stack> : null}
  </Drawer>;
}
