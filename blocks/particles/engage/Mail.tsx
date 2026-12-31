import { Archive, ArrowLeft, Bell, Clock, FileText, Forward, Inbox, MailOpen, MoreHorizontal, Paperclip, Reply, ReplyAll, Search, Star, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { Avatar, Button, Checkbox, Chip, ColorDot, EmptyState, FileCard, IconButton, InboxRow, INBOX_ROW_HEIGHT, MessageCard, Prose, Spacer, SplitView, Stack, Switch, Tag as MailTag, Text, Toolbar, VirtualList } from "../../src";
import { colors, drafts, threads } from "./mock";
import { Loaded, MailActions, Notice, root } from "./Shell";
import type { MailThread, ScreenProps } from "./types";

export const mailNames: Record<string, string> = { inbox: "Inbox", starred: "Starred", snoozed: "Snoozed", sent: "Sent", archive: "Archive", all: "All mail", spam: "Spam", trash: "Trash" };

export function MailPage(props: ScreenProps) {
  const { page, query, state, go, setQuery } = props;
  const view = page.split("/")[3] ?? "inbox";
  const id = page.split("/")[4];
  if (view === "drafts") return <DraftsPage {...props} />;
  const account = query.get("account");
  const label = query.get("label");
  const selected = (query.get("select") ?? "").split(",").filter(Boolean);
  const all = view === "inbox" ? threads : threads.filter((t) => view === "starred" ? t.starred : view === "snoozed" ? t.snoozed : view === "archive" || view === "all" || view === "sent" ? true : t.id === "invoice");
  const filtered = all.filter((t) => (!account || t.account?.toLowerCase() === account) && (!label || t.labels?.some((l) => l.name === label)) && (query.get("unread") !== "1" || t.unread));
  // Repeat the small fixture to make the independent scrolling region easy to review.
  const rows = Array.from({ length: 4 }, () => filtered).flat().map((thread, i) => ({ ...thread, key: `${thread.id}-${i}` }));
  const title = label ?? (account === "work" ? "Inbox · North Studio" : account === "personal" ? "Inbox · Personal" : mailNames[view] ?? "Mail");
  const allSelected = filtered.length > 0 && rows.every((t) => selected.includes(t.id));
  const toggleAll = () => setQuery({ select: allSelected ? null : rows.map((t) => t.id).join(",") });
  const toggle = (thread: string) => setQuery({ select: selected.includes(thread) ? selected.filter((s) => s !== thread).join(",") || null : [...selected, thread].join(",") });
  const list = <>
    <Toolbar label="Conversations">
      {selected.length ? <><Checkbox aria-label="Select all shown conversations" checked={allSelected} onCheckedChange={toggleAll} /><Text variant="muted" grow>{selected.length} selected</Text><MailActions go={go} /></> : <>
        <Checkbox aria-label="Select all shown conversations" checked={allSelected} onCheckedChange={toggleAll} /><Text as="h1" variant="heading" grow truncate>{title}</Text><Text variant="caption">{rows.length} conversations</Text><Text variant="caption">Unread</Text><Switch size="sm" aria-label="Only unread" checked={query.get("unread") === "1"} onCheckedChange={(on) => setQuery({ unread: on ? "1" : null })} />
      </>}
    </Toolbar>
    <Notice state={state} />
    <Loaded state={state} title={title} empty={<EmptyState size="fill" icon={<Inbox />} title={query.get("unread") === "1" ? "You’re all caught up" : "Nothing here"} description={query.get("unread") === "1" ? "No unread conversations in this view." : "New conversations will appear here."} />}>
      {rows.length ? <VirtualList label={title} count={rows.length} rowHeight={INBOX_ROW_HEIGHT} keyOf={(i) => rows[i]!.key} current={rows.findIndex((thread) => thread.id === id)}>{(i) => { const thread = rows[i]!; return <ThreadLine thread={thread} active={thread.id === id} selected={selected.includes(thread.id)} account={!!account} onOpen={() => go(`${root}/mail/${view}/${thread.id}${query.size ? `?${query}` : ""}`)} onSelect={() => toggle(thread.id)} />; }}</VirtualList> : <EmptyState size="fill" icon={<Search />} title="No conversations match" description="Try another account, label or read state." />}
    </Loaded>
  </>;
  return <SplitView list={list} detail={id ? <Conversation {...props} id={id} onClose={() => go(`${root}/mail/${view}`)} /> : undefined} empty={<EmptyState size="fill" icon={<MailOpen />} title="Choose a conversation" description="Read and reply without losing your place in the list." />} />;
}

function ThreadLine({ thread: t, active, selected, account, onOpen, onSelect }: { thread: MailThread; active: boolean; selected: boolean; account: boolean; onOpen: () => void; onSelect: () => void }) {
  const [starred, setStarred] = useState(!!t.starred);
  return <InboxRow title={t.people} subject={t.subject} snippet={t.snippet} time={t.time} count={t.count} unread={t.unread} active={active} selected={selected} onOpen={onOpen} onSelect={onSelect} starred={starred} onStar={() => setStarred(!starred)} marks={<>{t.files ? <Paperclip aria-label="With attachments" /> : null}{t.snoozed ? <Clock aria-label="Snoozed" /> : null}{!account && t.account ? <ColorDot color={t.account === "Work" ? colors.work : colors.personal} size="sm" /> : null}</>} tags={<>{t.labels?.slice(0, 1).map((l) => <MailTag key={l.name} color={l.color}>{l.name}</MailTag>)}</>} />;
}

function Conversation({ id, onClose, go, setQuery }: ScreenProps & { id: string; onClose: () => void }) {
  const t = threads.find((x) => x.id === id) ?? threads[0]!;
  return <>
    <Toolbar label="This conversation">
      <IconButton size="lg" label="Back to conversations" onClick={onClose}><ArrowLeft /></IconButton><Spacer />
      <IconButton size="lg" label="Archive" onClick={() => go(`${root}/mail/archive`)}><Archive /></IconButton><IconButton size="lg" label="Snooze" onClick={() => setQuery({ dialog: "snooze" })}><Bell /></IconButton><IconButton size="lg" label="Labels" onClick={() => setQuery({ dialog: "thread-label" })}><Tag /></IconButton><IconButton size="lg" label="Move to trash" variant="danger" onClick={() => setQuery({ dialog: "trash" })}><Trash2 /></IconButton><IconButton size="lg" label="More actions"><MoreHorizontal /></IconButton>
    </Toolbar>
    <Stack grow scroll="y" gap="md" padding="md">
      <Stack gap="sm"><Stack direction="row" gap="sm" align="center" wrap><Text as="h1" variant="title" wrap="anywhere">{t.subject}</Text><Chip readOnly size="sm" tone="info">Inbox</Chip></Stack><Stack direction="row" gap="xs" wrap>{t.labels?.map((l) => <MailTag key={l.name} color={l.color}>{l.name}</MailTag>)}</Stack></Stack>
      <MessageCard label="Earlier message from Alex" media={<Avatar name="Alex Morgan" size="sm" />} title="Alex Morgan" about="To Maya Chen" time="Mon, 16:24" snippet="Here is the first version of the launch timeline…" open={false} onToggle={() => {}} />
      <MessageCard label="Message from Maya Chen" media={<Avatar name="Maya Chen" size="sm" />} title="Maya Chen" about="To Alex Morgan, Theo Martin" time="Tue, 11:08" snippet="Thanks! The structure is clear. I have two small suggestions…" open={false} onToggle={() => {}} />
      <MessageCard label="Latest message from Maya Chen" media={<Avatar name="Maya Chen" size="sm" />} title="Maya Chen" about="To Alex Morgan · CC Theo Martin and Priya Shah" time="Today, 09:42" open marks={<Star aria-label="Starred" />} actions={<IconButton label="Reply to Maya" onClick={() => go(`${root}/mail/inbox/${id}?write=reply`)}><Reply /></IconButton>}>
        <Prose><p>Hi Alex,</p><p>The updated timeline looks good. I added the last two items we discussed, and the team is ready for Thursday.</p><p>Could you send the final checklist before our readiness call? Then everyone will have the same version.</p><p>Thanks,<br />Maya</p></Prose>
        <Stack direction="row" gap="sm" wrap><FileCard name="Launch-checklist.pdf" kind="application/pdf" size={284000} onOpen={() => {}} /><FileCard name="Timeline-final.fig" kind="application/octet-stream" size={1_800_000} onOpen={() => {}} /></Stack>
      </MessageCard>
      <Stack direction="row" gap="sm" wrap><Button variant="secondary" onClick={() => go(`${root}/mail/inbox/${id}?write=reply`)}><Reply />Reply</Button><Button variant="secondary" onClick={() => go(`${root}/mail/inbox/${id}?write=reply`)}><ReplyAll />Reply all</Button><Button variant="secondary" onClick={() => go(`${root}/mail/inbox/${id}?write=forward`)}><Forward />Forward</Button></Stack>
    </Stack>
  </>;
}

function DraftsPage({ go, state }: ScreenProps) {
  const rows = Array.from({ length: 5 }, () => drafts).flat().map((draft, i) => ({ ...draft, key: `${draft.id}-${i}` }));
  return <><Toolbar label="Drafts"><Text as="h1" variant="heading" grow>Drafts</Text><Text variant="caption">{rows.length} unfinished</Text></Toolbar><Notice state={state} /><Loaded state={state} title="Drafts" empty={<EmptyState size="fill" icon={<FileText />} title="No unfinished mail" description="When you close a message you’re writing, you’ll find it here." />}>
    <VirtualList label="Drafts" count={rows.length} rowHeight={INBOX_ROW_HEIGHT} keyOf={(i) => rows[i]!.key}>{(i) => { const d = rows[i]!; return <InboxRow title={d.to || "No recipient"} subject={d.title} snippet={d.snippet} time={d.time} active={d.id === "reply-launch"} onOpen={() => go(`${root}/mail/inbox?write=${d.id}`)} action={<Button size="xs" variant="soft" onClick={() => go(`${root}/mail/inbox?write=${d.id}`)}>Continue writing</Button>} />; }}</VirtualList>
  </Loaded></>;
}

