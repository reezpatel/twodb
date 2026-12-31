import { ArrowLeft, Mail, MessageSquare, MoreHorizontal, Pencil, Plus, Search, Star, Trash2, Users } from "lucide-react";
import { Avatar, Button, EmptyState, Fact, Facts, IconButton, InboxRow, Input, Section, Select, Spacer, SplitView, Stack, Text, Toolbar } from "../../src";
import { contacts } from "./mock";
import { Loaded, Notice, root } from "./Shell";
import type { Contact, ScreenProps } from "./types";

export function ContactsPage(props: ScreenProps) {
  const { page, query, state, go, setQuery } = props;
  const id = page.split("/")[3];
  const group = query.get("group");
  const selected = (query.get("select") ?? "").split(",").filter(Boolean);
  const all = contacts.filter((c) => !group || group === "starred" ? !group || c.starred : c.group === group);
  const person = contacts.find((c) => c.id === id);
  const list = <>
    <Toolbar label="Contacts">
      {selected.length ? <><Text variant="muted" grow>{selected.length} selected</Text><Button size="sm" variant="secondary" disabled={selected.length < 2} onClick={() => setQuery({ dialog: "merge" })}>Merge</Button><Button size="sm" variant="quiet" onClick={() => setQuery({ select: null })}>Cancel</Button></> : <>
        <Input type="search" aria-label="Search contacts" placeholder="Find a person" startIcon={<Search />} /><IconButton size="lg" label="New contact" onClick={() => setQuery({ dialog: "contact" })}><Plus /></IconButton>
      </>}
    </Toolbar>
    <Toolbar label="Contact group"><Select aria-label="Group" size="sm" value={group ?? ""} onValueChange={(v) => setQuery({ group: v || null })} options={[{ value: "", label: "All contacts" }, { value: "starred", label: "Favourites" }, { value: "Work", label: "Work" }, { value: "Friends", label: "Friends" }, { value: "Family", label: "Family" }]} /><IconButton label="Group options"><MoreHorizontal /></IconButton></Toolbar>
    <Notice state={state} />
    <Loaded state={state} title="Contacts" empty={<EmptyState size="fill" icon={<Users />} title={group ? "Nobody in this group" : "No contacts yet"} description="Add someone, or connect your phone and Google contacts." action={<Button onClick={() => setQuery({ dialog: "contact" })}><Plus />New contact</Button>} />}>
      <div className="min-h-0 flex-1 overflow-y-auto">{all.map((c) => <InboxRow key={c.id} title={c.name} snippet={c.email} time="" media={<Avatar name={c.name} size="sm" />} active={c.id === id} selected={selected.includes(c.id)} onSelect={() => setQuery({ select: selected.includes(c.id) ? selected.filter((s) => s !== c.id).join(",") || null : [...selected, c.id].join(",") })} onOpen={() => go(`${root}/contacts/${c.id}${query.size ? `?${query}` : ""}`)} marks={c.starred ? <Star aria-label="Favourite" /> : null} />)}</div>
    </Loaded>
  </>;
  return <SplitView width="sm" list={list} detail={person ? <Person {...props} person={person} /> : undefined} empty={<EmptyState size="fill" icon={<Users />} title="Choose a person" description="Contact details and recent conversations will appear here." />} />;
}

function Person({ person: c, go, setQuery }: ScreenProps & { person: Contact }) {
  return <>
    <Toolbar label="This contact"><IconButton size="lg" label="Back to contacts" onClick={() => go(`${root}/contacts`)}><ArrowLeft /></IconButton><Spacer /><IconButton size="lg" label={c.starred ? "Remove from favourites" : "Add to favourites"} active={c.starred}><Star /></IconButton><IconButton size="lg" label="Edit contact" onClick={() => setQuery({ dialog: "contact" })}><Pencil /></IconButton><IconButton size="lg" label="Delete contact" variant="danger" onClick={() => setQuery({ dialog: "delete-contact" })}><Trash2 /></IconButton></Toolbar>
    <Stack grow scroll="y" padding="lg" gap="lg">
      <Stack align="center" gap="sm" padding="md"><Avatar name={c.name} size="xl" /><Text as="h1" variant="title" align="center">{c.name}</Text><Text variant="muted">{c.role ? `${c.role} · ` : ""}{c.company ?? c.group}</Text><Stack direction="row" gap="sm" padding="sm"><Button size="sm" onClick={() => go(`${root}/mail/inbox?write=new&to=${encodeURIComponent(c.email)}`)}><Mail />Write</Button><Button size="sm" variant="secondary" onClick={() => go(`${root}/sms?new=1&to=${encodeURIComponent(c.phone)}`)}><MessageSquare />Message</Button></Stack></Stack>
      <Facts label="Contact details"><Fact name="Email" font="mono">{c.email}</Fact><Fact name="Phone" font="mono">{c.phone}</Fact>{c.company ? <Fact name="Company">{c.company}{c.role ? ` · ${c.role}` : ""}</Fact> : null}<Fact name="Group">{c.group}</Fact><Fact name="Source">{c.source ?? "TwoDB"}{c.source === "Phone" ? " · read-only on the web" : ""}</Fact>{c.note ? <Fact name="Notes">{c.note}</Fact> : null}</Facts>
      <Section title="Recent conversations" description="Mail and messages with this person."><InboxRow title={c.name} subject="Re: Launch plan — final details" snippet="The updated timeline looks good. I added the last two items…" time="09:42" onOpen={() => go(`${root}/mail/inbox/launch`)} /><InboxRow title={c.name} snippet="Could you send the link when you have a moment?" time="Tue" onOpen={() => go(`${root}/sms/${c.id}`)} /></Section>
    </Stack>
  </>;
}

