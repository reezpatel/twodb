import { AskDialog, dayAt, type Id, Loaded, newId, TextDialog, useSettled } from "@twodb/app-kit";
import {
  Avatar, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, InboxRow, INBOX_ROW_HEIGHT, Input, PageHeader, Rows, Row, Section, Select, Spacer, SplitView, Stack, Tag, Text, Toolbar,
  useLargeViewport, VirtualList,
} from "@twodb/blocks";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowLeft, Mail, MessageSquare, MoreHorizontal, Pencil, Plus, Search, Star, Trash2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation, useParams } from "react-router";
import type { Contact, ContactGroupRow } from "../api/engage.ts";
import { ThreadLine } from "../mail/ThreadList.tsx";
import { useThreadActions } from "../mail/data.ts";
import { useEngage } from "../parts/context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { usePhoto } from "../parts/names.ts";
import { useGo } from "../parts/nav.tsx";
import { PartWarnings, useGoogle } from "../settings/connect.tsx";
import { useWrite } from "../write/open.tsx";
import { EditContact } from "./EditContact.tsx";

function Photo({ of: c, size }: { of: Contact; size: "sm" | "md" | "xl" }) {
  return <Avatar name={c.contact.name || "?"} src={usePhoto(c.contact)} size={size} />;
}

/** Shown among the groups. Ids are longer, so none is the same. */
const STARRED = "starred";

export function ContactsPage() {
  const { host, start, me } = useEngage();
  const { id } = useParams();
  const { search } = useLocation();
  const routeLabel = new URLSearchParams(search).get("label");
  const go = useGo();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<ReadonlyMap<string, Contact>>(new Map());
  const [create, setCreate] = useState(false);
  const [newGroup, setNewGroup] = useState<ContactGroupRow | "new">();
  const [merge, setMerge] = useState(false);
  const [dropGroup, setDropGroup] = useState(false);
  const words = useSettled(text.trim());
  const list = useInfiniteQuery({
    queryKey: ["contacts", "list", words, routeLabel ?? ""],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("engage.contact.list", { text: words || null, group: (routeLabel && routeLabel !== STARRED ? routeLabel : null) as Id<"ContactGroupRow"> | null, starred_only: routeLabel === STARRED, after: pageParam, count: 100 }),
    getNextPageParam: (p) => p.next,
  });
  const all = useMemo(() => list.data?.pages.flatMap((p) => p.contacts) ?? [], [list.data]);
  const here = start.groups.find((g) => g.id === routeLabel);
  const chosen = [...picked.values()];
  const google = useGoogle();
  const from = start.accounts.find((a) => a.provider === "gmail" && !a.contacts && a.state !== "removing");
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const more = () => void (hasNextPage && !isFetchingNextPage && fetchNextPage());
  return (
    <>
      <SplitView
        width="sm"
        list={
          <>
            <Toolbar label="Contacts">
              {chosen.length ? (
                <>
                  <Text variant="muted" grow truncate>
                    {chosen.length} selected
                  </Text>
                  <Button size="sm" variant="secondary" disabled={chosen.length < 2} onClick={() => setMerge(true)}>
                    Merge
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setPicked(new Map())}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Input type="search" aria-label="Search contacts" placeholder="Search contacts" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} />
                  <IconButton size="lg" label="New contact" onClick={() => setCreate(true)}>
                    <Plus />
                  </IconButton>
                </>
              )}
            </Toolbar>
            <Toolbar label="Groups">
              <Select aria-label="Group" size="sm" value={routeLabel ?? ""} onValueChange={(value) => go(value ? `/contacts?label=${encodeURIComponent(value)}` : "/contacts")} options={[{ value: "", label: "All contacts" }, { value: STARRED, label: "Favourites" }, ...start.groups.map((g) => ({ value: g.id, label: g.name }))]} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="Options for groups">
                    <MoreHorizontal />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setNewGroup("new")}>New group</DropdownMenuItem>
                  {here ? <DropdownMenuItem onSelect={() => setNewGroup(here)}>Rename “{here.name}”</DropdownMenuItem> : null}
                  {here ? <DropdownMenuItem onSelect={() => setDropGroup(true)}>Delete “{here.name}”</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </Toolbar>
            <PartWarnings accounts={start.accounts} part="contacts" />
            <Loaded of={list}>
              {() =>
                all.length ? (
                  <VirtualList label="Contacts" count={all.length} rowHeight={INBOX_ROW_HEIGHT} keyOf={(i) => all[i]!.contact.id} onNearEnd={more} footer={isFetchingNextPage ? <Text variant="muted">Loading…</Text> : null}>
                    {(i) => {
                      const c = all[i]!;
                      const on = picked.has(c.contact.id);
                      return (
                        <InboxRow
                          title={c.contact.name || "Without a name"}
                          snippet={c.values.find((v) => v.kind === "email" || v.kind === "phone")?.value ?? c.contact.company}
                          time=""
                          marks={c.contact.starred ? <Star aria-label="Favourite" /> : null}
                          active={c.contact.id === id}
                          selected={on}
                          onSelect={() =>
                            setPicked((now) => {
                              const n = new Map(now);
                              if (!n.delete(c.contact.id)) n.set(c.contact.id, c);
                              return n;
                            })
                          }
                          onOpen={() => go(`/contacts/${c.contact.id}`)}
                        />
                      );
                    }}
                  </VirtualList>
                ) : (
                  <EmptyState size="fill" icon={<Users />} title={words ? "Nobody found" : "No contacts yet"} action={from && !words && !routeLabel ? <Button onClick={() => google.run({ account: from, contacts: true })}>Use those of {from.address}</Button> : undefined} />
                )
              }
            </Loaded>
          </>
        }
        detail={id ? <PersonPage key={id} id={id} /> : undefined}
        empty={<EmptyState size="fill" icon={<Users />} title="Choose somebody" />}
      />
      {create ? <EditContact onClose={() => setCreate(false)} onSaved={(id) => go(`/contacts/${id}`)} /> : null}
      {newGroup ? (
        <TextDialog
          title={newGroup === "new" ? "New group" : "Rename group"}
          label="Name"
          submit={newGroup === "new" ? "Create" : "Save"}
          start={newGroup === "new" ? "" : newGroup.name}
          areas={["contacts"]}
          onClose={() => setNewGroup(undefined)}
          run={(name) => host.call("engage.contact.save_group", { group: newGroup === "new" ? { id: newId(), owner_id: me.user, name } : { ...newGroup, name } })}
        />
      ) : null}
      {dropGroup && here ? (
        <AskDialog title={`Delete “${here.name}”?`} submit="Delete" areas={["contacts"]} onClose={() => setDropGroup(false)} onDone={() => go("/contacts")} run={() => host.call("engage.contact.delete_group", { id: here.id })}>
          The people in it stay.
        </AskDialog>
      ) : null}
      {merge ? <Merge of={chosen} onClose={() => setMerge(false)} onDone={(id) => { setPicked(new Map()); go(`/contacts/${id}`); }} /> : null}
    </>
  );
}

function Merge({ of, onClose, onDone }: { of: Contact[]; onClose: () => void; onDone: (id: string) => void }) {
  const { host } = useEngage();
  const [keep, setKeep] = useState<string>(of[0]!.contact.id);
  const ids = [keep, ...of.map((c) => c.contact.id).filter((id) => id !== keep)];
  return (
    <AskDialog title={`Merge ${of.length} contacts?`} submit="Merge" danger={false} areas={["contacts"]} onClose={onClose} onDone={() => onDone(keep)} run={() => host.call("engage.contact.merge", { ids })} done="They are one contact now.">
      <Stack gap="md">
        <Text variant="muted">All addresses, numbers and groups are kept. This cannot be undone.</Text>
        <Select aria-label="The name to keep" value={keep} onValueChange={setKeep} options={of.map((c) => ({ value: c.contact.id, label: `Keep the name “${c.contact.name}”` }))} />
      </Stack>
    </AskDialog>
  );
}

const web = (v: string) => (/^https?:\/\//i.test(v) ? v : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v) ? `https://${v}` : undefined);

function PersonPage({ id }: { id: string }) {
  const { host, start, show } = useEngage();
  const { write } = useWrite();
  const large = useLargeViewport();
  const go = useGo();
  const [open, setOpen] = useState<"edit" | "delete">();
  const contact = useRead("contacts", "engage.contact.get", { id });
  const star = useQuickAction((c: Contact) => host.call("engage.contact.save", { contact: { ...c, contact: { ...c.contact, starred: !c.contact.starred } } }), ["contacts"]);
  return (
    <Loaded of={contact}>
      {(c) => {
        const p = c.contact;
        const readOnly = p.source === "phone";
        return (
          <>
            <Toolbar label="This contact">
              {large ? null : (
                <IconButton size="lg" label="Back to the list" onClick={() => go("/contacts")}>
                  <ArrowLeft />
                </IconButton>
              )}
              <Spacer />
              {readOnly ? (
                <Text variant="caption">From your phone; it can only be read.</Text>
              ) : (
                <>
                  <IconButton size="lg" label={p.starred ? "Remove from favourites" : "Add to favourites"} active={p.starred} aria-pressed={p.starred} onClick={() => star.run(c)}>
                    <Star />
                  </IconButton>
                  <IconButton size="lg" label="Edit" onClick={() => setOpen("edit")}>
                    <Pencil />
                  </IconButton>
                  <IconButton size="lg" label="Delete" variant="danger" onClick={() => setOpen("delete")}>
                    <Trash2 />
                  </IconButton>
                </>
              )}
            </Toolbar>
            <Stack grow scroll="y" padding="lg">
              <PageHeader eyebrow={<Photo of={c} size="xl" />} title={p.name || "Without a name"} description={[p.job, p.company].filter(Boolean).join(", ")} />
              <Stack direction="row" gap="xs" wrap>
                {start.groups.filter((g) => c.groups.includes(g.id)).map((g) => (
                  <Tag key={g.id}>{g.name}</Tag>
                ))}
              </Stack>
              {c.values.length ? (
                <Section title="How to reach them">
                  <Rows>
                    {c.values.map((v) => {
                      const address = v.kind === "web" ? web(v.value) : undefined;
                      return (
                        <Row
                          key={v.id}
                          title={v.value}
                          description={v.label || { email: "Mail", phone: "Phone", address: "Address", web: "Website" }[v.kind]}
                          actions={
                            v.kind === "email" ? (
                              <IconButton label={`Write to ${v.value}`} onClick={() => write({ recipients: [{ name: p.name, address: v.value }] })}>
                                <Mail />
                              </IconButton>
                            ) : v.kind === "phone" && start.lines.length ? (
                              <IconButton label={`Send an SMS to ${v.value}`} onClick={() => go(`/sms/new?to=${encodeURIComponent(v.plain || v.value)}`)}>
                                <MessageSquare />
                              </IconButton>
                            ) : address ? (
                              <Button size="sm" variant="quiet" onClick={() => host.openPage(address)}>
                                Open
                              </Button>
                            ) : null
                          }
                        />
                      );
                    })}
                  </Rows>
                </Section>
              ) : null}
              {p.birthday || p.notes ? (
                <Section title="More">
                  {p.birthday ? <Text>Birthday: {p.birthday}</Text> : null}
                  {p.notes ? <Text>{p.notes}</Text> : null}
                </Section>
              ) : null}
              <Everything of={c} />
              <Text variant="caption">Changed {show.full(p.edited_at)}</Text>
            </Stack>
            {open === "edit" ? <EditContact of={c} onClose={() => setOpen(undefined)} /> : null}
            {open === "delete" ? (
              <AskDialog title={`Delete ${p.name}?`} submit="Delete" areas={["contacts"]} onClose={() => setOpen(undefined)} onDone={() => go("/contacts")} run={() => host.call("engage.contact.delete", { id: p.id })} done="The contact was deleted.">
                {p.account_id ? "It is also deleted at the provider. Mails and messages stay." : "Mails and messages with this person stay."}
              </AskDialog>
            ) : null}
          </>
        );
      }}
    </Loaded>
  );
}

/** Mails, events and SMS with somebody. One search for each address, as a search needs all its words. */
function Everything({ of: c }: { of: Contact }) {
  const reach = [...new Set(c.values.filter((v) => v.kind === "email" || v.kind === "phone").map((v) => v.plain || v.value))].slice(0, 5);
  return (
    <Section title={`Everything with ${c.contact.first_name || c.contact.name || "this contact"}`}>
      {reach.length ? reach.map((text) => <Reached key={text} text={text} named={reach.length > 1} />) : <Text variant="caption">Add an address or a number to see mails, events and messages.</Text>}
    </Section>
  );
}

function Reached({ text, named }: { text: string; named: boolean }) {
  const { show, zone } = useEngage();
  const go = useGo();
  const actions = useThreadActions();
  const found = useRead("mail", "engage.search", { text, kinds: ["mail", "events", "sms"], after: null, count: 20 });
  return (
    <Loaded of={found}>
      {(f) => (
        <Stack gap="md">
          {named ? <Text variant="subheading">{text}</Text> : null}
          {f.threads.length + f.events.length + f.sms.length === 0 ? <Text variant="caption">Nothing yet.</Text> : null}
          <Stack>
            {f.threads.map((t) => (
              <ThreadLine key={t.thread.id} of={t} onOpen={() => go(`/mail/all/${t.thread.id}`)} onStar={() => actions.star([t])} />
            ))}
          </Stack>
          {f.events.length || f.sms.length ? (
            <Rows>
              {f.events.map((e) => (
                <Row
                  key={e.id}
                  title={e.title}
                  description={`Event, ${show.full(e.starts_at)}`}
                  actions={
                    <Button size="sm" variant="quiet" aria-label={`Show the day of ${e.title}`} onClick={() => go(`/calendar/day/${dayAt(e.starts_at, e.all_day ? "UTC" : zone)}`)}>
                      Show
                    </Button>
                  }
                />
              ))}
              {f.sms.map((s) => (
                <Row
                  key={s.id}
                  title={s.body}
                  description={`SMS, ${show.full(s.at)}`}
                  actions={
                    <Button size="sm" variant="quiet" aria-label={`Open the SMS from ${show.full(s.at)}`} onClick={() => go(`/sms/${s.thread_id}`)}>
                      Open
                    </Button>
                  }
                />
              ))}
            </Rows>
          ) : null}
        </Stack>
      )}
    </Loaded>
  );
}
