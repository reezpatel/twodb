import { Bell, ChevronRight, Download, FileSpreadsheet, Lock, Plus, Repeat2, Tags } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, Badge, Button, Card, CardContent, Field, Input, PageHeader, Rows, Row, Select, Stack, Switch, Tabs, Text } from "../../src";
import { categories, people, repeating } from "./mock.tsx";
import { money, PageState } from "./show";
import type { ScreenProps } from "./types";

export function SettingsPage({ state, query, go, openDialog, toast }: ScreenProps) {
  const section = query.get("section") ?? "general";
  const [tab, setTab] = useState(section);
  const select = (value: string) => { setTab(value); go(`/fincal/settings${value === "general" ? "" : `/${value}`}`); };
  return <>
    <PageHeader title="Settings" description="Household defaults, shared categories and payees, repeating entries, exports and privacy." />
    <Tabs label="Settings section" value={tab} onValueChange={select} items={[{ value: "general", label: "General" }, { value: "categories", label: "Categories" }, { value: "payees", label: "Payees" }, { value: "repeating", label: "Repeating" }, { value: "export", label: "Export" }]} className="mb-4" />
    <PageState state={state}>
      {tab === "general" ? <GeneralSettings toast={toast} /> : tab === "categories" ? <Categories /> : tab === "payees" ? <Payees /> : tab === "repeating" ? <Repeating openDialog={openDialog} /> : <ExportSettings toast={toast} />}
    </PageState>
  </>;
}

function GeneralSettings({ toast }: { toast: ScreenProps["toast"] }) {
  return <div className="grid max-w-3xl gap-4"><Card><CardContent><Stack gap="md"><Text as="h3" type="heading-5">Household</Text><Field label="Household name"><Input defaultValue="Mehta household" /></Field><div className="grid grid-cols-2 gap-3"><Field label="Currency"><Select defaultValue="inr" options={[{ value: "inr", label: "Indian rupee (INR)" }]} /></Field><Field label="Number format"><Select defaultValue="in" options={[{ value: "in", label: "Indian · ₹12,34,567.00" }]} /></Field></div><Text type="caption">Fincal’s first release supports India and INR only.</Text><Button width="fit" onClick={() => toast("Household settings saved in this preview.", "success")}>Save changes</Button></Stack></CardContent></Card><Card><CardContent><Stack gap="md"><Text as="h3" type="heading-5">Members</Text>{people.map((person, index) => <Stack key={person.id} direction="row" align="center" gap="sm"><Avatar name={person.name} size="sm" /><Stack grow><Text type="body-bold">{person.name}</Text><Text type="caption">{index ? "Member · can edit own accounts" : "Owner · full access"}</Text></Stack><Badge>{index ? "Member" : "Owner"}</Badge></Stack>)}<Text type="caption">Everyone sees everything. Only the owner of an account can change its details.</Text></Stack></CardContent></Card><Card><CardContent><Stack gap="md"><Stack direction="row" align="center" gap="sm"><Bell /><Text as="h3" type="heading-5">Notices</Text></Stack>{["Budget reaches 80%", "Budget reaches 100%", "Repeating payment is due", "Manual asset value is 30 days old"].map((label) => <label key={label} className="typ-body flex items-center gap-3"><Switch defaultChecked /><Text grow>{label}</Text></label>)}</Stack></CardContent></Card><Card><CardContent><Stack gap="sm"><Lock /><Text as="h3" type="heading-5">App privacy</Text><Text type="body-muted">The Mac and Android app can use the device lock or fingerprint. The web app stays online only.</Text><Button variant="outline" width="fit">Privacy options</Button></Stack></CardContent></Card></div>;
}

function Categories() {
  return <Stack gap="md"><Stack direction="row" align="center" justify="between"><Text type="body-muted">One category per transaction, shared by the household.</Text><Button size="sm"><Plus /> New category</Button></Stack><Card><CardContent className="p-0"><Rows><>{categories.map((category) => <Row key={category.name} media={<Tags />} title={category.name} badges={<Badge>{category.owner}</Badge>} description={`${category.payees} payees · ${money(category.monthly)} this month`} actions={<Button size="sm" variant="ghost">Edit <ChevronRight /></Button>} />)}</></Rows></CardContent></Card><Alert tone="info" title="One category, always">Transactions cannot be split across categories. Use tags or custom fields for extra context.</Alert></Stack>;
}

function Payees() {
  return <Stack gap="md"><Stack direction="row" align="center" justify="between"><Text type="body-muted">Payees remember their usual category, account and payment method.</Text><Button size="sm"><Plus /> New payee</Button></Stack><Card><CardContent className="p-0"><Rows>{["BigBasket", "Café Madras", "Green Leaf Organics", "Nilaya Properties", "Uber"].map((name, index) => <Row key={name} media={<Avatar name={name} size="sm" />} title={name} description={`${["Groceries", "Dining", "Groceries", "Rent", "Transport"][index]} · ${[12, 5, 8, 24, 16][index]} transactions`} actions={<><Button size="sm" variant="ghost">Merge</Button><Button size="sm" variant="ghost">Edit</Button></>} />)}</Rows></CardContent></Card><Text type="caption">Merging keeps every transaction and moves both payees’ defaults to the one you keep.</Text></Stack>;
}

function Repeating({ openDialog }: { openDialog: ScreenProps["openDialog"] }) {
  return <Stack gap="md"><Stack direction="row" align="center" justify="between"><Text type="body-muted">Rent, salary, subscriptions, EMIs and SIPs—added on a schedule you control.</Text><Button size="sm" onClick={() => openDialog("transaction")}><Plus /> New repeating</Button></Stack><Card><CardContent className="p-0"><Rows>{repeating.map((item) => <Row key={item.name} media={<Repeat2 />} title={item.name} badges={<Badge tone="info">Active</Badge>} description={`${item.detail} · next ${item.next}`} actions={<><Text type="body-bold" className="tabular-nums">{money(item.amount)}</Text><Button size="sm" variant="ghost">Edit</Button></>} />)}</Rows></CardContent></Card><Alert title="Automatic or suggested?">Each repeating entry can be added automatically, or wait in Review on its due date. Nothing is read from your bank or messages.</Alert></Stack>;
}

function ExportSettings({ toast }: { toast: ScreenProps["toast"] }) {
  return <div className="grid max-w-3xl gap-4"><Card hatched><CardContent><Stack gap="md"><FileSpreadsheet /><Text as="h3" type="heading-5">Take your data with you</Text><Text type="body-muted">Export transactions as CSV or Excel, using the same filters as the transaction list. Attachments are exported separately.</Text><Stack direction="row" gap="sm" wrap><Button onClick={() => toast("CSV export prepared in this preview.", "success")}><Download /> Export CSV</Button><Button variant="outline" onClick={() => toast("Excel export prepared in this preview.", "success")}><Download /> Export Excel</Button></Stack></Stack></CardContent></Card><Alert tone="info" title="Typing only, by design">Fincal does not import CSV, Excel or PDF statements in this release. It does not read bank SMS or email, and it has no AI dependency.</Alert></div>;
}
