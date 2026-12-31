import { dayAt, Loaded, newId, useToasts } from "@twodb/app-kit";
import { Alert, Avatar, Button, ChatSurface, ChatThread, Chip, ColorDot, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, IconButton, Input, PageHeader, Popover, PopoverContent, PopoverTrigger, Row, Rows, Select, Stack, Text, Toolbar, useLargeViewport, type ChatSurfaceConversation } from "@twodb/blocks";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Archive, ArrowLeft, Check, Copy, Inbox, MessageSquare, MoreHorizontal, Pencil, Smartphone, Tag, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import type { LabelRow, SmsFileRow, SmsLineRow, SmsRow, SmsThreadRow } from "../api/engage.ts";
import { begun } from "../lib/begun.ts";
import { useEngage } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { useCallers, useStored } from "../parts/names.ts";
import { useGo } from "../parts/nav.tsx";

const VIEWS = ["inbox", "spam", "trash"];
const OFFLINE = 5 * 60_000;
const isOnline = (l: SmsLineRow | undefined, now = Date.now()) => !!l && now - l.seen_at < OFFLINE;
const lineName = (l: SmsLineRow) => l.number || l.sim;
const canAnswer = (n: string) => /^\+?[\d\s()-]{3,}$/.test(n);

/** All conversations in the current view. Only the selected one loads its messages. */
export function SmsPage() {
  const { host, start, show } = useEngage();
  const { id } = useParams();
  const { search } = useLocation();
  const go = useGo();
  const q = new URLSearchParams(search);
  const label = q.get("label");
  const view = VIEWS.includes(q.get("view") ?? "") ? q.get("view")! : "inbox";
  const [line, setLine] = useState("");
  const direct = useQuery({ queryKey: ["sms", "thread", id], enabled: !!id && id !== "new", queryFn: () => host.call("engage.sms.thread", { id: id as SmsThreadRow["id"] }) });
  const list = useInfiniteQuery({ queryKey: ["sms", "threads", view, line, label], initialPageParam: null as string | null, queryFn: ({ pageParam }) => host.call("engage.sms.threads", { view, lines: line ? [line] : [], label: label as LabelRow["id"] | null, after: pageParam, count: 50 }), getNextPageParam: (p) => p.next });
  const pages = list.data?.pages;
  const threads = useMemo(() => pages?.flatMap((p) => p.threads) ?? [], [pages]);
  const labels = useMemo(() => { const all = new Map<string, string[]>(); for (const l of pages?.flatMap((p) => p.labels) ?? []) all.set(l.thread_id, [...(all.get(l.thread_id) ?? []), l.label_id]); return all; }, [pages]);
  const numbers = useMemo(() => [...new Set(threads.flatMap((t) => t.numbers))], [threads]);
  const people = useCallers(numbers);
  const to = (thread: string) => go(`/sms${thread ? `/${thread}` : ""}${search}`);
  if (id === "new") return <NewMessage to={q.get("to") ?? ""} onClose={() => to("")} onSent={to} />;
  const selected = threads.find((t) => t.id === id) ?? direct.data?.thread;
  return <Loaded of={list}>{() => <ChatSurface
    label="Messages" activeId={selected?.id ?? ""} viewerId="me"
    conversations={(selected && !threads.some((t) => t.id === selected.id) ? [...threads, selected] : threads).map((thread) => {
      const name = thread.numbers.map((n) => people[numbers.indexOf(n)]?.name || n).join(", ") || "Unknown";
      const sim = start.lines.find((l) => l.id === thread.line_id);
      return { id: thread.id, title: name, description: `${sim?.sim ?? "Phone"} SIM · ${isOnline(sim) ? "phone online" : "phone offline"}`, avatar: <Avatar name={name} src={people[numbers.indexOf(thread.numbers[0]!)]?.photo ?? undefined} />, members: thread.numbers.map((n) => ({ id: n, name: people[numbers.indexOf(n)]?.name || n })), messages: [{ id: `${thread.id}-preview`, authorId: thread.id, body: thread.snippet, text: thread.snippet, time: show.short(thread.last_at) }], unread: thread.last_in_at > thread.seen_at ? 1 : 0, muted: thread.muted, labels: thread.id === direct.data?.thread.id ? direct.data.labels.map((l) => l.label_id) : labels.get(thread.id) ?? [] };
    })}
    onSelect={to} onSend={() => {}} onBack={() => to("")}
    details={false} variant="flush" controls={{ calls: false, reactions: false, menu: false, attachments: false }}
    conversationPreview={(c) => { const t = threads.find((t) => t.id === c.id); return { text: t?.snippet || "No messages yet", time: t ? show.short(t.last_at) : "" }; }}
    onInboxEnd={() => { if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage(); }} inboxFooter={list.isFetchingNextPage ? <Text variant="caption">Loading…</Text> : undefined}
    inboxActions={<>{start.lines.length > 1 ? <Select aria-label="Phone line" size="sm" value={line} onValueChange={setLine} options={[{ value: "", label: "All lines" }, ...start.lines.map((l) => ({ value: l.id, label: lineName(l), icon: <ColorDot color={l.color} /> }))]} /> : null}<IconButton label="New message" onClick={() => to("new")}><Pencil /></IconButton></>}
    threadContent={selected ? <Messages key={selected.id} known={selected} labels={direct.data?.thread.id === selected.id ? direct.data.labels.map((l) => l.label_id) : labels.get(selected.id) ?? []} onClose={() => to("")} /> : <EmptyState size="fill" icon={<MessageSquare />} title="Choose a conversation" />}
  />}</Loaded>;
}

/** The real conversation is a slot of the shared surface, including its header and composer. */
function Messages({ known, labels: assigned, onClose }: { known: SmsThreadRow; labels: string[]; onClose: () => void }) {
  const { host, start, zone } = useEngage();
  const large = useLargeViewport();
  const { toast } = useToasts();
  const id = known.id;
  const [block, setBlock] = useState(false);
  const [line, setLine] = useState(known.line_id);
  const [labels, setLabels] = useState(assigned);
  const list = useInfiniteQuery({ queryKey: ["sms", "messages", id], initialPageParam: null as string | null, queryFn: ({ pageParam }) => host.call("engage.sms.list", { thread: id, after: pageParam, count: 50 }), getNextPageParam: (p) => p.next });
  const messages = useMemo(() => (list.data?.pages.flatMap((p) => p.messages) ?? []).toSorted((a, b) => a.at - b.at), [list.data]);
  const files = useMemo(() => list.data?.pages.flatMap((p) => p.files) ?? [], [list.data]);
  const numbers = known.numbers;
  const sim = start.lines.find((l) => l.id === line) ?? start.lines.find((l) => l.id === known.line_id);
  const online = isOnline(sim);
  const change = useQuickAction((c: { place?: string; read?: boolean; muted?: boolean; add_labels?: string[]; remove_labels?: string[] }) => host.call("engage.sms.change", { ids: [id], place: c.place ?? null, read: c.read ?? null, muted: c.muted ?? null, starred: null, add_labels: c.add_labels ?? [], remove_labels: c.remove_labels ?? [] }), ["sms"]);
  const was = known.place;
  const move = useQuickAction((place: string) => host.call("engage.sms.change", { ids: [id], place, read: null, muted: null, starred: null, add_labels: [], remove_labels: [] }), ["sms"], (_, place) => { const words: Record<string, string> = { inbox: "moved to the inbox", archive: "archived", spam: "marked as spam", trash: "moved to the trash" }; toast(`Conversation ${words[place]}`, { action: place === was ? undefined : { label: "Undo", run: () => move.run(was) } }); });
  const put = (place: string) => { move.run(place); onClose(); };
  useEffect(() => { if (known.last_in_at > known.seen_at) change.run({ read: true }); }, [id, known.last_in_at, known.seen_at]);
  const answerable = numbers.length > 0 && numbers.every(canAnswer);
  const toggleLabel = (label: LabelRow) => { const has = labels.includes(label.id); setLabels(has ? labels.filter((l) => l !== label.id) : [...labels, label.id]); change.run(has ? { remove_labels: [label.id] } : { add_labels: [label.id] }); };
  return <>
    <Toolbar label="This conversation">{large ? null : <IconButton size="lg" label="Back to conversations" onClick={onClose}><ArrowLeft /></IconButton>}<Chip readOnly dot size="sm" tone={online ? "success" : "warning"} icon={<Smartphone />}>{online ? "Phone online" : "Phone offline"}</Chip><DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Message labels"><Tag /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">{start.labels.map((l) => <DropdownMenuItem key={l.id} onSelect={() => toggleLabel(l)}><ColorDot color={l.color} />{l.name}{labels.includes(l.id) ? <Check /> : null}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>{was !== "inbox" ? <IconButton size="lg" label="Move to the inbox" onClick={() => put("inbox")}><Inbox /></IconButton> : <IconButton size="lg" label="Archive" onClick={() => put("archive")}><Archive /></IconButton>}<DropdownMenu><DropdownMenuTrigger asChild><IconButton size="lg" label="More"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => { change.run({ read: false }); onClose(); }}>Mark as unread</DropdownMenuItem><DropdownMenuItem onSelect={() => change.run({ muted: !known.muted })}>{known.muted ? "Notify again" : "Mute"}</DropdownMenuItem>{was === "spam" ? null : <DropdownMenuItem onSelect={() => put("spam")}>Spam</DropdownMenuItem>}<DropdownMenuItem onSelect={() => put("trash")}>Move to the trash</DropdownMenuItem><DropdownMenuItem onSelect={() => setBlock(true)}>Block</DropdownMenuItem></DropdownMenuContent></DropdownMenu></Toolbar>
    <Loaded of={list}>{() => <ChatHistory messages={messages} files={files} zone={zone} online={online} group={numbers.length > 1} hasMore={!!list.hasNextPage} busy={list.isFetchingNextPage} more={() => void list.fetchNextPage()} />}</Loaded>
    {answerable && sim ? <Composer line={sim.id} numbers={numbers} sendActions={<SimPicker lines={start.lines} line={sim.id} onLine={setLine} />} /> : list.data ? <Stack padding="md" divider="top"><Text variant="caption">This sender cannot be answered.</Text></Stack> : null}
    {block ? <AskBlock numbers={numbers} id={id} onClose={() => setBlock(false)} onDone={onClose} /> : null}
  </>;
}

function ChatHistory({ messages, files, zone, online, group, hasMore, busy, more }: { messages: SmsRow[]; files: SmsFileRow[]; zone: string; online: boolean; group: boolean; hasMore: boolean; busy: boolean; more: () => void }) {
  const { show } = useEngage();
  return <ChatHistoryFrame>{hasMore ? <Stack align="center"><Button size="sm" variant="quiet" loading={busy} onClick={more}>Show earlier messages</Button></Stack> : null}{messages.map((m, i) => <One key={m.id} of={m} files={files.filter((f) => f.sms_id === m.id)} day={i && dayAt(messages[i - 1]!.at, zone) === dayAt(m.at, zone) ? undefined : show.day(dayAt(m.at, zone))} online={online} group={group} />)}</ChatHistoryFrame>;
}
import { ChatBubble, ChatDivider, ChatLog, ChatPicture } from "@twodb/blocks";
function ChatHistoryFrame({ children }: { children: React.ReactNode }) { return <ChatLog label="Messages">{children}</ChatLog>; }

const states: Record<string, string> = { sending: "Being sent", sent: "Sent", delivered: "Delivered", failed: "Not sent", unsure: "Maybe not sent" };
function One({ of: m, files, day, online, group }: { of: SmsRow; files: SmsFileRow[]; day?: string; online: boolean; group: boolean }) {
  const { host, show } = useEngage(); const { toast } = useToasts(); const copy = useCopy();
  const mine = m.direction === "out"; const failed = mine && (m.state === "failed" || m.state === "unsure"); const waiting = m.state === "queued";
  const drop = useQuickAction(() => host.call("engage.sms.delete", { id: m.id }), ["sms"]);
  const next = useRef(newId<"SmsRow">());
  const again = useQuickAction(async () => { await host.call("engage.sms.send", { id: next.current, line: m.line_id, numbers: [m.number], body: m.body }); await host.call("engage.sms.delete", { id: m.id }); }, ["sms"], () => toast("Message handed to your phone."));
  const save = useQuickAction(async (f: SmsFileRow) => host.openFile(await host.call("kernel.file.download_link", { table: "engage__sms_file", key: [f.sms_id, f.id], file: f.file, name: `mms.${f.kind.split("/")[1]?.replace(/\W.*/, "") ?? "bin"}`, image: null })), []);
  const state = waiting ? (online ? "Waits for the phone" : "Waits until the phone is connected") : (states[m.state] ?? "");
  return <>{day ? <ChatDivider>{day}</ChatDivider> : null}<ChatBubble side={mine ? "mine" : "theirs"} tone={failed ? "failed" : waiting ? "waiting" : "normal"} meta={<Text as="span" variant={failed ? "danger" : "caption"}>{[group && !mine ? m.number : "", show.time(m.at), mine ? state : "", failed ? m.problem : ""].filter(Boolean).join(" · ")}</Text>} actions={<>{m.code ? <Button size="xs" variant="soft" onClick={() => void copy(m.code!)}><Copy /> Copy {m.code}</Button> : null}{failed ? <Button size="xs" variant="soft" disabled={again.busy} onClick={() => again.run()}>Send again</Button> : null}{waiting ? <Button size="xs" variant="soft" disabled={drop.busy} onClick={() => drop.run()}>Take back</Button> : null}{!waiting ? <IconButton size="sm" label={`Delete the message from ${show.time(m.at)}`} variant="danger" onClick={() => drop.run()}><Trash2 /></IconButton> : null}</>}>{m.body}{files.map((f) => /^image\/(png|jpe?g|gif|webp)$/i.test(f.kind) ? <Picture key={f.id} of={f} onSave={() => save.run(f)} /> : <Button key={f.id} size="xs" variant="link" onClick={() => save.run(f)}>Save the file ({f.kind || "unknown kind"})</Button>)}</ChatBubble></>;
}
function Picture({ of: f, onSave }: { of: SmsFileRow; onSave: () => void }) { const picture = useStored("engage__sms_file", [f.sms_id, f.id], f.file, "large"); return <ChatPicture src={picture.data} failed={picture.isError} onOpen={onSave} />; }
function useCopy() { const { toast } = useToasts(); return (code: string) => navigator.clipboard.writeText(code).then(() => toast("The code was copied."), () => toast("The browser does not allow copying.", { tone: "error" })); }
function AskBlock({ numbers, id, onClose, onDone }: { numbers: string[]; id: string; onClose: () => void; onDone: () => void }) {
  const { host } = useEngage();
  return <AskBlockDialog numbers={numbers} onClose={onClose} onDone={onDone} run={async () => { for (const address of numbers) await host.call("engage.sender.save", { address, blocked: true, show_images: null }); await host.call("engage.sms.change", { ids: [id], place: "spam", read: true, muted: null, starred: null, add_labels: [], remove_labels: [] }); }} />;
}
import { AskDialog } from "@twodb/app-kit";
function AskBlockDialog({ numbers, onClose, onDone, run }: { numbers: string[]; onClose: () => void; onDone: () => void; run: () => Promise<void> }) { return <AskDialog title={`Block ${numbers.join(", ")}?`} submit="Block" areas={["sms"]} onClose={onClose} onDone={onDone} run={run}>New messages from there go to spam.</AskDialog>; }

/** How many SMS a text needs, as the phone company counts. */
export function smsCount(text: string): number { const simple = /^[\n\r !"#$%&'()*+,\-./0-9:;<=>?@A-Z_a-z£¥èéùìòÇØøÅåΔΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/.test(text); const length = simple ? text.length + (text.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : text.length; const [one, part] = simple ? [160, 153] : [70, 67]; return length <= one ? 1 : Math.ceil(length / part); }

function Composer({ line, numbers, onSent, sendActions }: { line: string; numbers: string[]; onSent?: (thread: string) => void; sendActions: React.ReactNode }) {
  const { host } = useEngage(); const id = useRef(newId<"SmsRow">()); const key = onSent ? "new" : `${line} ${numbers.join()}`;
  const [count, setCount] = useState(() => smsCount(begun.get(key) ?? ""));
  useEffect(() => { setCount(smsCount(begun.get(key) ?? "")); }, [key]);
  const send = useQuickAction(async (body: string) => { const row = await host.call("engage.sms.send", { id: id.current, line, numbers, body }); id.current = newId(); begun.delete(key); setCount(1); onSent?.(row.thread_id); return row; }, ["sms"]);
  const conversation: ChatSurfaceConversation = { id: "composer", title: "SMS", members: [{ id: "me", name: "You" }], messages: [] };
  return <ChatThread composerOnly variant="flush" conversation={conversation} viewerId="me" onSend={({ text }) => { if (text.trim() && numbers.length) { send.run(text.trim()); } }} controls={{ calls: false, menu: false, reactions: false, attachments: false }} sendActions={sendActions} initialDraft={begun.get(key) ?? ""} onDraftChange={(text) => { if (text) begun.set(key, text); else begun.delete(key); setCount(smsCount(text)); }} footer={send.busy ? <Text variant="caption">Sending…</Text> : count > 1 ? <Text variant="caption">{count} SMS</Text> : undefined} />;
}
function SimPicker({ lines, line, onLine }: { lines: SmsLineRow[]; line: string; onLine: (line: string) => void }) {
  const [open, setOpen] = useState(false); const current = lines.find((l) => l.id === line) ?? lines[0];
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><IconButton label={`Send with ${current?.sim ?? "phone"} SIM`} active={open}><Smartphone /></IconButton></PopoverTrigger><PopoverContent size="md" padding="sm" placement="top-end" aria-label="Choose a SIM"><Stack gap="sm"><Text type="body-bold">Send with</Text><Rows>{lines.map((l) => <Row key={l.id} media={<ColorDot color={l.color} />} title={<Button size="sm" variant="quiet" onClick={() => { onLine(l.id); setOpen(false); }}>{l.sim}</Button>} description={l.number} actions={l.id === current?.id ? <Check /> : null} />)}</Rows></Stack></PopoverContent></Popover>;
}
function NewMessage({ to, onClose, onSent }: { to: string; onClose: () => void; onSent: (thread: string) => void }) {
  const { start } = useEngage(); const [number, setNumber] = useState(to); const [line, setLine] = useState<string>((start.lines.find((l) => isOnline(l)) ?? start.lines[0])?.id ?? "");
  const numbers = number.split(/[,;]/).map((n) => n.replace(/[^\d+]/g, "")).filter((n) => /^\+?\d{3,15}$/.test(n)); const valid = numbers.length > 0 && numbers.every(canAnswer);
  return <><Toolbar label="New message"><IconButton label="Back to messages" onClick={onClose}><ArrowLeft /></IconButton><Text as="h1" variant="heading" grow>New message</Text></Toolbar><Stack padding="lg" gap="md"><PageHeader title="New SMS" description="Choose a recipient and the SIM of your connected phone." /><Field label="Number" hint="With the country code, e.g. +91 98765 43210. Separate several with commas." error={number && !valid ? "Enter a phone number with its country code." : undefined}><Input type="tel" aria-label="Number" value={number} onChange={(e) => setNumber(e.target.value)} autoFocus /></Field>{!isOnline(start.lines.find((l) => l.id === line)) ? <Alert tone="warning">This phone is not connected right now. The message waits for it, for up to 24 hours.</Alert> : null}</Stack>{valid ? <Composer line={line} numbers={numbers} onSent={onSent} sendActions={<SimPicker lines={start.lines} line={line} onLine={setLine} />} /> : <EmptyState size="fill" icon={<Smartphone />} title="Who should receive it?" description="Enter a number above to start writing." />}</>;
}
