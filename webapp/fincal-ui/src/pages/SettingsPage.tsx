import { Badge, Button, Card, CardContent, Field, Input, PageHeader, Select, Stack, Switch, Tabs, Text } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { localZone, newId } from "@twodb/app-kit";
import { useFincal } from "../context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { dayName, kindName } from "../lib/format.ts";

export function SettingsPage() {
  const { part = "categories" } = useParams();
  const { start, me, openAccount, host, openDialog } = useFincal();
  const repeats = useRead("settings", "fincal.repeat.list", {});
  const [tab, setTab] = useState(part);
  const savePreference = useQuickAction((preference: import("../api/fincal.ts").PreferenceRow) => host.call("fincal.preference.save", { preference }), ["settings"], "Preferences saved.");
  const preference = start.preference ?? { id: newId<"PreferenceRow">(), owner_id: me.user, default_account: null, time_zone: localZone(), view: "household", notify_suggestions: true, notify_dues: true, notify_budgets: true };
  const dialog = openDialog;
  return <>
    <PageHeader title="Settings" description="Shared categories and payees, repeating transactions, and your private Fincal preferences." />
    <Tabs label="Settings section" value={tab} onValueChange={setTab} items={[{ value: "categories", label: "Categories" }, { value: "payees", label: "Payees" }, { value: "repeating", label: "Repeating" }, { value: "preferences", label: "Preferences" }]} className="mb-5" />
    {tab === "categories" ? <Stack gap="md"><SectionTitle title="Categories" description="One shared list for the household." action={<Button onClick={() => dialog("category")}><Plus /> New category</Button>} /><GridList items={start.categories.filter((c) => !c.archived).map((category) => ({ id: category.id, title: category.name, description: kindName(category.kind), value: <Button size="sm" variant="outline" onClick={() => dialog("category", category.id)}>Edit</Button> }))} /></Stack> : null}
    {tab === "payees" ? <Payees /> : null}
    {tab === "repeating" ? <Stack gap="md"><SectionTitle title="Repeating transactions" description="Rent, salary, subscriptions, EMI and SIPs. Automatic entries are idempotent; others wait in Review." action={<Button onClick={() => dialog("repeat")}><Plus /> New repeating transaction</Button>} />{repeats.error ? <Problem error={repeats.error} /> : repeats.data?.length ? <GridList items={repeats.data.map((info) => ({ id: info.repeat.id, title: info.repeat.name, description: `${kindName(info.repeat.kind)} · ${info.repeat.repeats} · ${info.repeat.automatic ? "automatic" : "asks in Review"}`, value: <Stack align="end"><Money kind={info.repeat.kind} value={info.repeat.amount} /><Text type="caption">{info.next ? `Next ${dayName(info.next)}` : "Paused"}</Text><Button size="sm" variant="outline" onClick={() => dialog("repeat", info.repeat.id)}>Edit</Button></Stack> }))} /> : <Nothing title="No repeating transactions" description="Add rent, salary or a subscription once and let Fincal prepare it each time." />}</Stack> : null}
    {tab === "preferences" ? <Card><CardContent><Stack gap="lg"><SectionTitle title="Your preferences" description="Private to you; these are not household accounting settings." /><Field label="Default account"><Select value={preference.default_account ?? ""} onValueChange={(v) => savePreference.run({ ...preference, default_account: v || null })} options={[{ value: "", label: "Choose each time" }, ...start.accounts.filter((a) => a.account.owner_id === me.user).map((a) => ({ value: a.account.id as string, label: a.account.name }))]} /></Field><Field label="Time zone"><Input value={preference.time_zone} onChange={(e) => savePreference.run({ ...preference, time_zone: e.target.value })} /></Field>{([["notify_suggestions", "Review reminders"], ["notify_dues", "Card and payment due reminders"], ["notify_budgets", "Budget warnings at 80% and 100%"]] as const).map(([key, label]) => <Stack key={key} direction="row" align="center" justify="between"><Text>{label}</Text><Switch checked={preference[key]} onCheckedChange={(checked) => savePreference.run({ ...preference, [key]: checked })} /></Stack>)}{openAccount ? <Button variant="outline" onClick={openAccount}>Workspaces, encryption and sync</Button> : null}</Stack></CardContent></Card> : null}
  </>;
}
function GridList({ items }: { items: { id: string; title: string; description: string; value: React.ReactNode }[] }) {
  return <Card><CardContent className="p-0"><ul className="divide-y divide-outline">{items.map((item) => <li key={item.id} className="flex items-center justify-between gap-4 px-4 py-3"><Stack gap="xs"><Text type="body-bold">{item.title}</Text><Text type="caption">{item.description}</Text></Stack>{item.value}</li>)}</ul></CardContent></Card>;
}
function Payees() {
  const [text, setText] = useState("");
  const found = useRead("settings", "fincal.payee.suggest", { text }, true);
  return <Stack gap="md"><SectionTitle title="Payees" description="Search the shared list. A payee’s usual category fills new transactions." /><Field label="Find a payee"><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Start typing a name" /></Field><GridList items={(found.data ?? []).map((payee) => ({ id: payee.id, title: payee.name, description: payee.category_id ? "Usual category saved" : "No usual category", value: <Badge>Shared</Badge> }))} /></Stack>;
}
