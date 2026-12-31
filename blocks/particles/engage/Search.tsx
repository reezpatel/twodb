import { CalendarDays, Mail, MessageSquare, Search } from "lucide-react";
import { useState } from "react";
import { Avatar, Button, ButtonGroup, Disclosure, EmptyState, InboxRow, Input, Rows, Row, Stack, Text, Toolbar } from "../../src";
import { contacts, smsThreads, threads } from "./mock";
import { Loaded, root } from "./Shell";
import type { ScreenProps } from "./types";

const help = [["from:maya", "From somebody"], ["to:theo", "To somebody"], ["subject:launch", "In the subject"], ["label:invoices", "With a label"], ["has:file", "With attachments"], ["before:2027-01-01", "Before a day"], ["after:2026-12-01", "After a day"], ["in:trash", "Also in the trash"]];

export function SearchPage({ query, state, setQuery, go }: ScreenProps) {
  const [text, setText] = useState(query.get("q") ?? "");
  const asked = query.get("q") ?? "";
  const kind = query.get("in") ?? "mail";
  return <>
    <Toolbar label="Search everything" wrap><Input type="search" aria-label="Search everything" placeholder="Search mail, events, people and messages" size="lg" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setQuery({ q: text || null }); }} /><Button size="sm" onClick={() => setQuery({ q: text || null })}>Search</Button><ButtonGroup aria-label="Search in">{[["mail", "Mail"], ["events", "Events"], ["contacts", "Contacts"], ["sms", "SMS"]].map(([value, label]) => <Button key={value} size="sm" variant="secondary" active={value === kind} onClick={() => setQuery({ in: value === "mail" ? null : (value ?? "mail") })}>{label}</Button>)}</ButtonGroup></Toolbar>
    {!asked ? <Stack padding="lg" gap="md"><Stack gap="xs"><Text as="h1" variant="heading">Find anything in Engage</Text><Text variant="muted">Search across your connected accounts. Spam and trash are left out unless you ask for them.</Text></Stack><Disclosure label="Search more precisely" defaultOpen><Rows>{help.map(([word, about]) => <Row key={word} title={<code>{word}</code>} description={about} />)}</Rows></Disclosure></Stack> : <Loaded state={state} title="Search results" empty={<EmptyState size="fill" icon={<Search />} title="Nothing found" description={`No ${kind} match “${asked}”. Try fewer words or a different area.`} />}>
      {state === "error" ? null : <div className="min-h-0 flex-1 overflow-y-auto"><div className="flex items-center gap-2 border-b border-outline px-3 py-2"><Text variant="muted" grow>Results for “{asked}”</Text><Text variant="caption">{kind === "mail" ? 3 : kind === "events" ? 2 : kind === "contacts" ? 2 : 1} results</Text></div><Results kind={kind} go={go} /></div>}
    </Loaded>}
  </>;
}

function Results({ kind, go }: { kind: string; go: ScreenProps["go"] }) {
  if (kind === "contacts") return <>{contacts.slice(0, 2).map((c) => <InboxRow key={c.id} title={c.name} snippet={`${c.email} · ${c.company ?? c.group}`} time="" media={<Avatar name={c.name} size="sm" />} onOpen={() => go(`${root}/contacts/${c.id}`)} />)}</>;
  if (kind === "sms") return <>{smsThreads.slice(0, 1).map((t) => <InboxRow key={t.id} title={t.name} snippet={t.snippet} time={t.time} media={<MessageSquare />} onOpen={() => go(`${root}/sms/${t.id}`)} />)}</>;
  if (kind === "events") return <Rows><Row media={<CalendarDays />} title="Launch readiness" description="Thursday, 7 January · 09:30 – 10:15 · Video call" actions={<Button size="sm" variant="secondary" onClick={() => go(`${root}/calendar/week?event=launch-call`)}>Open</Button>} /><Row media={<CalendarDays />} title="Launch handover" description="Friday, 8 January · 14:00 – 15:30 · North Studio" actions={<Button size="sm" variant="secondary" onClick={() => go(`${root}/calendar/week?event=handover`)}>Open</Button>} /></Rows>;
  return <>{threads.slice(0, 3).map((t) => <InboxRow key={t.id} title={t.people} subject={t.subject} snippet={t.snippet} time={t.time} unread={t.unread} media={<Mail />} onOpen={() => go(`${root}/mail/inbox/${t.id}`)} />)}</>;
}

