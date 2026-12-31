import { Check, MessageSquare, Pencil, Smartphone, Tag } from "lucide-react";
import { useState } from "react";
import { Avatar, Button, ChatSurface, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Chip, EmptyState, IconButton, Popover, PopoverContent, PopoverTrigger, Row, Rows, Select, Stack, Text, Toolbar, type ChatMessage, type ChatSurfaceConversation } from "../../src";
import { smsThreads } from "./mock";
import { Loaded, root } from "./Shell";
import type { ScreenProps } from "./types";

const history: Record<string, ChatMessage[]> = {
  elena: [
    { id: "e1", authorId: "elena", text: "Hi! Are we still on for coffee tomorrow?", body: "Hi! Are we still on for coffee tomorrow?", time: "16:42", date: "Monday" },
    { id: "e2", authorId: "me", text: "Yes, absolutely. Does three work for you?", body: "Yes, absolutely. Does three work for you?", time: "16:48", date: "Monday", delivery: "read" },
    { id: "e3", authorId: "elena", text: "Perfect. Café Kaya?", body: "Perfect. Café Kaya?", time: "16:49", date: "Monday" },
    { id: "e4", authorId: "elena", text: "I’m near the station now. I can pick up something for breakfast.", body: "I’m near the station now. I can pick up something for breakfast.", time: "09:30", date: "Today" },
    { id: "e5", authorId: "me", text: "A coffee would be lovely, thank you!", body: "A coffee would be lovely, thank you!", time: "09:32", date: "Today", delivery: "arrived" },
    { id: "e6", authorId: "elena", text: "Perfect, see you at the station at 10!", body: "Perfect, see you at the station at 10!", time: "09:34", date: "Today" },
  ],
  bank: [
    { id: "b1", authorId: "bank", text: "Your verification code is 482 913. It expires in 10 minutes.", body: "Your verification code is 482 913. It expires in 10 minutes.", time: "09:12", date: "Today", actions: [{ id: "copy", label: "Copy 482913" }] },
  ],
  jonas: [{ id: "j1", authorId: "jonas", text: "I left the book with Sarah. You can pick it up whenever suits you.", body: "I left the book with Sarah. You can pick it up whenever suits you.", time: "Yesterday", date: "Yesterday" }],
  delivery: [{ id: "d1", authorId: "delivery", text: "Your parcel will arrive today between 14:00 and 16:00.", body: "Your parcel will arrive today between 14:00 and 16:00.", time: "Yesterday", date: "Yesterday" }],
  maya: [{ id: "m1", authorId: "maya", text: "Could you send the link when you have a moment?", body: "Could you send the link when you have a moment?", time: "Tue", date: "Tuesday" }],
};

export function SmsPage(props: ScreenProps) {
  const { page, query, state } = props;
  const id = page.split("/")[3];
  const view = query.get("view") ?? "inbox";
  const label = query.get("label");
  const labeled = label ? smsThreads.filter((t) => t.labels?.includes(label)) : smsThreads;
  const first = labeled[0]?.id;
  const thread = labeled.find((t) => t.id === id);
  const list = <Loaded state={state} title="Messages" empty={<EmptyState size="fill" icon={<MessageSquare />} title={label ? `No messages labeled ${label}` : view === "codes" ? "No recent codes" : "No messages here"} description="SMS from your connected Android phone will appear here." />}>
      <SmsChat {...props} threadId={thread?.id ?? first ?? smsThreads[0]!.id} />
    </Loaded>;
  if (query.get("new")) return <NewMessage {...props} />;
  return list;
}

function SmsChat({ threadId, state, go, setQuery, toast, query }: ScreenProps & { threadId: string }) {
  const [conversations, setConversations] = useState<ChatSurfaceConversation[]>(() => smsThreads.map((t) => ({
    id: t.id, title: t.name, description: `${t.sim} SIM · phone online`, avatar: <Avatar name={t.name} />,
    members: [{ id: t.id, name: t.name, role: `${t.sim} SIM` }, { id: "me", name: "Alex Morgan", role: "You" }],
    messages: history[t.id] ?? [{ id: `${t.id}-1`, authorId: t.id, text: t.snippet, body: t.snippet, time: t.time, date: "Today" }],
    unread: t.unread ? 1 : 0, labels: t.labels,
  })));
  const offline = state === "offline";
  const line = query.get("line") === "work" ? "work" : "personal";
  const current = conversations.find((c) => c.id === threadId);
  const toggleLabel = (label: string) => setConversations((all) => all.map((c) => c.id === threadId ? { ...c, labels: c.labels?.includes(label) ? c.labels.filter((l) => l !== label) : [...(c.labels ?? []), label] } : c));
  return <ChatSurface
    label="Messages"
    conversations={conversations.filter((c) => (!query.get("label") || c.labels?.includes(query.get("label")!)) && (query.get("view") !== "codes" || c.id === "bank"))}
    activeId={threadId}
    viewerId="me"
    onSelect={(id) => { const next = new URLSearchParams(query); next.delete("label"); go(`${root}/sms/${id}${next.size ? `?${next}` : ""}`); }}
    onSend={({ conversationId, text }) => {
      setConversations((all) => all.map((c) => c.id === conversationId ? { ...c, messages: [...c.messages, { id: `local-${c.messages.length + 1}`, authorId: "me", text, body: text, time: "Now", date: "Today", delivery: offline ? "waiting" : "arrived" }] } : c));
      toast(offline ? "Message queued on your phone in this preview." : "Message sent in this preview.");
    }}
    onMessageAction={(_, action) => { if (action === "copy") { void navigator.clipboard?.writeText("482913"); toast("Code copied in this preview."); } }}
    details={false}
    variant="flush"
    controls={{ calls: false, reactions: false }}
    inboxActions={<IconButton label="New message" onClick={() => go(`${root}/sms?new=1`)}><Pencil /></IconButton>}
    actions={<><DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Message labels"><Tag /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => toggleLabel("Personal")}><Tag />Personal{current?.labels?.includes("Personal") ? <Check /> : null}</DropdownMenuItem><DropdownMenuItem onSelect={() => toggleLabel("Work")}><Tag />Work{current?.labels?.includes("Work") ? <Check /> : null}</DropdownMenuItem></DropdownMenuContent></DropdownMenu><Chip readOnly dot size="sm" tone={offline ? "warning" : "success"} icon={<Smartphone />}>{offline ? "Phone offline" : "Phone online"}</Chip></>}
    sendActions={<SimPicker line={line} onLine={(value) => setQuery({ line: value })} />}
  />;
}

function NewMessage({ go, query, toast, setQuery }: ScreenProps) {
  const [to, setTo] = useState(query.get("to") ?? "");
  return <>
    <Toolbar label="New message"><Button variant="quiet" size="sm" onClick={() => go(`${root}/sms`)}>Cancel</Button><Text as="h1" variant="heading" grow>New message</Text></Toolbar>
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4"><Select aria-label="Recipient" value={to} onValueChange={setTo} options={[{ value: "", label: "Choose a person" }, { value: "Elena Rossi", label: "Elena Rossi · +45 31 84 20 16" }, { value: "Maya Chen", label: "Maya Chen · +45 52 19 11 03" }]} /><ChatSurface hideInbox details={false} variant="flush" label="New SMS" activeId="new" viewerId="me" conversations={[{ id: "new", title: to || "New message", description: "Choose a recipient and SIM", members: [{ id: "me", name: "Alex Morgan" }], messages: [] }]} onSelect={() => {}} onSend={() => { toast("Message sent in this preview."); go(`${root}/sms/elena`); }} controls={{ calls: false, menu: false, reactions: false }} sendActions={<SimPicker line={query.get("line") === "work" ? "work" : "personal"} onLine={(line) => setQuery({ line })} />} /></div>
  </>;
}


function SimPicker({ line, onLine }: { line: string; onLine: (line: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = line === "work" ? "Work" : "Personal";
  const choose = (value: string) => { onLine(value); setOpen(false); };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><IconButton label={`Send with ${current} SIM`} active={open}><Smartphone /></IconButton></PopoverTrigger>
    <PopoverContent size="md" padding="sm" placement="top-end" aria-label="Choose a SIM">
      <Stack gap="sm"><Stack gap="none" padding="sm"><Text type="body-bold">Send with</Text><Text variant="caption">Choose a line on your phone</Text></Stack>
        <Rows>{[{ id: "personal", name: "Personal", number: "+45 31 22 84 90", sim: "SIM 1" }, { id: "work", name: "Work", number: "+45 52 18 20 11", sim: "SIM 2" }].map((item) => <Row key={item.id} media={<Smartphone />} title={item.name} description={`${item.number} · ${item.sim}`} actions={<IconButton label={`Use ${item.name} SIM`} active={line === item.id} onClick={() => choose(item.id)}>{line === item.id ? <Check /> : <Smartphone />}</IconButton>} />)}</Rows>
      </Stack>
    </PopoverContent>
  </Popover>;
}
