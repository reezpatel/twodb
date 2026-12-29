import { Button, Card, CardContent, Drawer, PageHeader, Stack, Text } from "@twodb/blocks";
import { Check, GitMerge, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem } from "../parts/show.tsx";
import { dayName, kindName } from "../lib/format.ts";

export function SuggestionsPage() {
  const { start } = useFincal();
  const host = useHost();
  const [state, setState] = useState("waiting");
  const [selected, setSelected] = useState<string | null>(null);
  const page = useRead("suggestions", "fincal.suggestion.list", { state, after: null, count: 100 });
  const accept = useQuickAction((ids: string[]) => host.call("fincal.suggestion.accept", { ids }), ["suggestions", "transactions", "accounts", "reports"], "Suggestions accepted.");
  const dismiss = useQuickAction((ids: string[]) => host.call("fincal.suggestion.dismiss", { ids, back: false }), ["suggestions"], "Suggestions dismissed.");
  const restore = useQuickAction((ids: string[]) => host.call("fincal.suggestion.dismiss", { ids, back: true }), ["suggestions"], "Suggestions restored.");
  const join = useQuickAction(({ id, transaction }: { id: string; transaction: string }) => host.call("fincal.suggestion.join", { id, transaction }), ["suggestions", "transactions"], "Marked as an existing transaction.");
  const current = page.data?.suggestions.find((s) => s.suggestion.id === selected);
  return <>
    <PageHeader title="Review" description="Repeating payments and incoming transfers wait for your decision. Nothing becomes a transaction until you accept it." actions={<Button variant="outline" onClick={() => setState(state === "waiting" ? "dismissed" : "waiting")}>{state === "waiting" ? "Dismissed" : "Waiting"}</Button>} />
    {page.error ? <Problem error={page.error} retry={() => void page.refetch()} /> : !page.data ? <Text type="body-muted">Reading suggestions…</Text> : !page.data.suggestions.length ? <Nothing title={state === "waiting" ? "You are all caught up" : "Nothing dismissed"} description={state === "waiting" ? "Repeating payments and transfers will appear here when they need you." : "Dismissed items can be restored from here."} /> : <Card><CardContent className="p-0"><ul className="divide-y divide-outline">{page.data.suggestions.map((info) => { const s = info.suggestion; const account = start.accounts.find((a) => a.account.id === s.account_id)?.account.name; return <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3"><Stack grow gap="xs" className="min-w-48"><Text type="body-bold">{s.payee || kindName(s.kind)}</Text><Text type="caption">{dayName(s.day)} · {account} · {s.source === "repeat" ? "Repeating payment" : "Incoming transfer"}</Text></Stack><Money kind={s.kind} value={s.amount} /><Stack direction="row" gap="xs">{s.state === "waiting" ? <><Button size="sm" onClick={() => accept.run([s.id])}><Check /> Accept</Button><Button size="sm" variant="outline" onClick={() => setSelected(s.id)}><GitMerge /> Already entered?</Button><Button size="sm" variant="ghost" onClick={() => dismiss.run([s.id])}><X /> Dismiss</Button></> : <Button size="sm" variant="outline" onClick={() => restore.run([s.id])}><RotateCcw /> Restore</Button>}</Stack></li>; })}</ul></CardContent></Card>}
    {current ? <Drawer open onOpenChange={(open) => !open && setSelected(null)} side="right" title="Is this already entered?" description="Choose the matching transaction; no duplicate will be created."><Stack gap="md">{current.like.length ? current.like.map((candidate) => <Card key={candidate.transaction.id}><CardContent><Stack gap="sm"><Text type="body-bold">{candidate.payee}</Text><Text type="caption">{dayName(candidate.transaction.day)}</Text><Money kind={candidate.transaction.kind} value={candidate.transaction.amount} /><Button size="sm" onClick={() => { join.run({ id: current.suggestion.id, transaction: candidate.transaction.id }); setSelected(null); }}><GitMerge /> Use this transaction</Button></Stack></CardContent></Card>) : <Text type="body-muted">No similar transactions found. Accept the suggestion to create a new transaction, or dismiss it.</Text>}</Stack></Drawer> : null}
  </>;
}
