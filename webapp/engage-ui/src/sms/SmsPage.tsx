import {
  Alert, Badge, Button, ButtonGroup, ChatBubble, ChatDivider, ChatLog, ChatPicture, ColorDot, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, IconButton, InboxRow, INBOX_ROW_HEIGHT, Input, Select, Spacer,
  SplitView, Stack, Text, Textarea, Toolbar, useLargeViewport, VirtualList,
} from "@twodb/blocks";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Archive, ArrowLeft, BellOff, Copy, Inbox, MessageSquare, MoreHorizontal, Pencil, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useParams } from "react-router";
import type { SmsFileRow, SmsLineRow, SmsRow, SmsThreadRow } from "../api/engage.ts";
import { begun } from "../lib/begun.ts";
import { newId } from "../lib/ids.ts";
import { dayAt } from "../lib/time.ts";
import { useEngage } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { useCallers, useStored } from "../parts/names.ts";
import { useGo } from "../parts/nav.ts";
import { useToasts } from "../parts/toasts.tsx";

const VIEWS = [{ value: "inbox", label: "Inbox" }, { value: "codes", label: "Codes" }, { value: "archive", label: "Archive" }, { value: "spam", label: "Spam" }, { value: "trash", label: "Trash" }];
const OFFLINE = 5 * 60_000;
/** Whether the phone was connected in the last minutes. */
const isOnline = (l: SmsLineRow | undefined, now = Date.now()) => !!l && now - l.seen_at < OFFLINE;
const lineName = (l: SmsLineRow) => l.number || l.sim;

function useCopy() {
  const { toast } = useToasts();
  return (code: string) =>
    navigator.clipboard.writeText(code).then(
      () => toast("The code was copied."),
      () => toast("The browser does not allow copying.", { tone: "error" }),
    );
}

export function SmsPage() {
  const { host, start } = useEngage();
  const { id } = useParams();
  const { search } = useLocation();
  const go = useGo();
  const q = new URLSearchParams(search);
  const view = VIEWS.some((v) => v.value === q.get("view")) ? q.get("view")! : "inbox";
  const [line, setLine] = useState("");
  const list = useInfiniteQuery({
    queryKey: ["sms", "threads", view, line],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("engage.sms.threads", { view, lines: line ? [line] : [], after: pageParam, count: 50 }),
    getNextPageParam: (p) => p.next,
  });
  const threads = useMemo(() => list.data?.pages.flatMap((p) => p.threads) ?? [], [list.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const to = (thread: string) => go(`/sms${thread ? `/${thread}` : ""}${view === "inbox" ? "" : `?view=${view}`}`);
  if (!start.lines.length)
    return <EmptyState size="fill" icon={<MessageSquare />} title="No phone yet" description="Install Engage on your Android phone and make it the SMS app there. Your messages then appear here, and you can send from here through the phone." />;
  return (
    <SplitView
      width="sm"
      list={
        <>
          <Toolbar label="Messages">
            <Select aria-label="Messages" size="sm" value={view} onValueChange={(v) => go(`/sms?view=${v}`)} options={VIEWS} />
            {start.lines.length > 1 ? <Select aria-label="Line" size="sm" value={line} onValueChange={setLine} options={[{ value: "", label: "All lines" }, ...start.lines.map((l) => ({ value: l.id, label: lineName(l), icon: <ColorDot color={l.color} /> }))]} /> : null}
            <IconButton size="lg" label="New message" onClick={() => to("new")}>
              <Pencil />
            </IconButton>
          </Toolbar>
          <Loaded of={list}>
            {() =>
              threads.length ? (
                <VirtualList label="Messages" count={threads.length} rowHeight={INBOX_ROW_HEIGHT} keyOf={(i) => threads[i]!.id} onNearEnd={() => void (hasNextPage && !isFetchingNextPage && fetchNextPage())}>
                  {(i) => <Line of={threads[i]!} active={threads[i]!.id === id} code={view === "codes"} onOpen={() => to(threads[i]!.id)} />}
                </VirtualList>
              ) : (
                <EmptyState size="fill" icon={<MessageSquare />} title="No messages here" />
              )
            }
          </Loaded>
        </>
      }
      detail={id === "new" ? <NewMessage key={q.get("to") ?? ""} to={q.get("to") ?? ""} onClose={() => to("")} onSent={to} /> : id ? <Messages key={id} id={id} known={threads.find((t) => t.id === id)} onClose={() => to("")} /> : undefined}
      empty={<EmptyState size="fill" icon={<MessageSquare />} title="Choose a conversation" />}
    />
  );
}

/** The names of all people in a conversation. */
function Names({ numbers, children }: { numbers: string[]; children: (names: string) => ReactNode }) {
  const people = useCallers(numbers);
  return children(numbers.map((n, i) => people[i]?.name || n).join(", ") || "Unknown");
}

function Line({ of: t, active, code, onOpen }: { of: SmsThreadRow; active: boolean; code: boolean; onOpen: () => void }) {
  const { start, show } = useEngage();
  const copy = useCopy();
  const line = start.lines.find((l) => l.id === t.line_id);
  const found = code ? t.snippet.match(/\b\d{4,8}\b/)?.[0] : undefined;
  return (
    <Names numbers={t.numbers}>
      {(names) => (
        <InboxRow
          title={names}
          snippet={t.snippet}
          time={show.short(t.last_at)}
          unread={t.last_in_at > t.seen_at}
          active={active}
          onOpen={onOpen}
          marks={
            <>
              {t.muted ? <BellOff aria-label="Muted" /> : null}
              {start.lines.length > 1 && line ? <ColorDot color={line.color} size="sm" /> : null}
            </>
          }
          action={
            found ? (
              <Button size="xs" variant="soft" onClick={() => void copy(found)}>
                <Copy /> Copy {found}
              </Button>
            ) : undefined
          }
        />
      )}
    </Names>
  );
}

function Messages({ id, known, onClose }: { id: string; known: SmsThreadRow | undefined; onClose: () => void }) {
  const { host, start, show, zone } = useEngage();
  const large = useLargeViewport();
  const [block, setBlock] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ["sms", "messages", id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("engage.sms.list", { thread: id, after: pageParam, count: 50 }),
    getNextPageParam: (p) => p.next,
  });
  const messages = useMemo(() => (list.data?.pages.flatMap((p) => p.messages) ?? []).toSorted((a, b) => a.at - b.at), [list.data]);
  const files = useMemo(() => list.data?.pages.flatMap((p) => p.files) ?? [], [list.data]);
  // A conversation opened from a search may be in no list.
  const numbers = known?.numbers ?? [...new Set(messages.map((m) => m.number))];
  const line = start.lines.find((l) => l.id === (known?.line_id ?? messages[0]?.line_id));
  const online = isOnline(line);
  const change = useQuickAction((c: { place?: string; read?: boolean; muted?: boolean }) => host.call("engage.sms.change", { ids: [id], place: c.place ?? null, read: c.read ?? null, muted: c.muted ?? null, starred: null }), ["sms"]);
  const { toast } = useToasts();
  const was = known?.place ?? "inbox";
  const move = useQuickAction((place: string) => host.call("engage.sms.change", { ids: [id], place, read: null, muted: null, starred: null }), ["sms"], (_, place) => {
    const words: Record<string, string> = { inbox: "moved to the inbox", archive: "archived", spam: "marked as spam", trash: "moved to the trash" };
    toast(`Conversation ${words[place]}`, { action: place === was ? undefined : { label: "Undo", run: () => move.run(was) } });
  });
  const put = (place: string) => {
    move.run(place);
    onClose();
  };
  // Seen when it is open, and again if something new comes while it is.
  const newIn = known && known.last_in_at > known.seen_at ? known.last_in_at : 0;
  const { run } = change;
  useEffect(() => {
    if (newIn) run({ read: true });
  }, [newIn, run]);
  // Names such as "BANK" cannot be answered.
  const canAnswer = numbers.length > 0 && numbers.every((n) => /^\+?[\d\s()-]{3,}$/.test(n));
  return (
    <>
      <Toolbar label="This conversation">
        {large ? null : (
          <IconButton size="lg" label="Back to the list" onClick={onClose}>
            <ArrowLeft />
          </IconButton>
        )}
        <Names numbers={numbers}>
          {(names) => (
            <Text as="h1" variant="heading" truncate grow>
              {names}
            </Text>
          )}
        </Names>
        {start.lines.length > 1 && line ? (
          <Badge size="sm" width="short" title={line.sim} icon={<ColorDot color={line.color} size="sm" />}>
            {line.sim}
          </Badge>
        ) : null}
        {known && known.place !== "inbox" ? (
          <IconButton size="lg" label="Move to the inbox" onClick={() => put("inbox")}>
            <Inbox />
          </IconButton>
        ) : (
          <IconButton size="lg" label="Archive" onClick={() => put("archive")}>
            <Archive />
          </IconButton>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton size="lg" label="More">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                change.run({ read: false });
                onClose();
              }}
            >
              Mark as unread
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => change.run({ muted: !known?.muted })}>{known?.muted ? "Notify again" : "Mute"}</DropdownMenuItem>
            {was === "spam" ? null : <DropdownMenuItem onSelect={() => put("spam")}>Spam</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => put("trash")}>Move to the trash</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setBlock(true)}>Block</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Toolbar>
      <Loaded of={list}>
        {() => (
          <ChatLog label="Messages" newest={messages.at(-1)?.id}>
            {list.hasNextPage ? (
              <Stack align="center">
                <Button size="sm" variant="quiet" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  Show earlier messages
                </Button>
              </Stack>
            ) : null}
            {messages.map((m, i) => {
              const day = dayAt(m.at, zone);
              const before = messages[i - 1];
              return <One key={m.id} of={m} files={files.filter((f) => f.sms_id === m.id)} day={before && dayAt(before.at, zone) === day ? undefined : show.day(day)} online={online} group={numbers.length > 1} />;
            })}
          </ChatLog>
        )}
      </Loaded>
      {canAnswer && line ? (
        <Composer line={line.id} numbers={numbers} />
      ) : list.data ? (
        <Stack padding="md" divider="top">
          <Text variant="caption">This sender cannot be answered.</Text>
        </Stack>
      ) : null}
      {block ? (
        <AskDialog
          title={`Block ${numbers.join(", ")}?`}
          submit="Block"
          areas={["sms"]}
          onClose={() => setBlock(false)}
          onDone={onClose}
          run={async () => {
            for (const address of numbers) await host.call("engage.sender.save", { address, blocked: true, show_images: null });
            await host.call("engage.sms.change", { ids: [id], place: "spam", read: true, muted: null, starred: null });
          }}
        >
          New messages from there go to spam.
        </AskDialog>
      ) : null}
    </>
  );
}

const states: Record<string, string> = { sending: "Being sent", sent: "Sent", delivered: "Delivered", failed: "Not sent", unsure: "Maybe not sent" };

function One({ of: m, files, day, online, group }: { of: SmsRow; files: SmsFileRow[]; day?: string; online: boolean; group: boolean }) {
  const { host, show } = useEngage();
  const copy = useCopy();
  const mine = m.direction === "out";
  const failed = mine && (m.state === "failed" || m.state === "unsure");
  const waiting = m.state === "queued";
  const drop = useQuickAction(() => host.call("engage.sms.delete", { id: m.id }), ["sms"]);
  // The same id if the second step fails and it is pressed again.
  const next = useRef(newId<"SmsRow">());
  const again = useQuickAction(async () => {
    await host.call("engage.sms.send", { id: next.current, line: m.line_id, numbers: [m.number], body: m.body });
    await host.call("engage.sms.delete", { id: m.id });
  }, ["sms"]);
  const save = useQuickAction(async (f: SmsFileRow) => host.openFile(await host.call("kernel.file.download_link", { table: "engage__sms_file", key: [f.sms_id, f.id], file: f.file, name: `mms.${f.kind.split("/")[1]?.replace(/\W.*/, "") ?? "bin"}`, image: null })), []);
  const state = waiting ? (online ? "Waits for the phone" : "Waits until the phone is connected") : (states[m.state] ?? "");
  return (
    <>
      {day ? <ChatDivider>{day}</ChatDivider> : null}
      <ChatBubble
        side={mine ? "mine" : "theirs"}
        tone={failed ? "failed" : waiting ? "waiting" : "normal"}
        meta={
          <Text as="span" variant={failed ? "danger" : "caption"}>
            {[group && !mine ? m.number : "", show.time(m.at), mine ? state : "", failed ? m.problem : ""].filter(Boolean).join(" · ")}
          </Text>
        }
        actions={
          <>
            {m.code ? (
              <Button size="xs" variant="soft" onClick={() => void copy(m.code!)}>
                <Copy /> Copy {m.code}
              </Button>
            ) : null}
            {failed ? (
              <Button size="xs" variant="soft" disabled={again.busy} onClick={() => again.run()}>
                Send again
              </Button>
            ) : null}
            {waiting ? (
              <Button size="xs" variant="soft" disabled={drop.busy} onClick={() => drop.run()}>
                Take back
              </Button>
            ) : null}
            {!waiting ? (
              <IconButton size="sm" label={`Delete the message from ${show.time(m.at)}`} variant="danger" onClick={() => drop.run()}>
                <Trash2 />
              </IconButton>
            ) : null}
          </>
        }
      >
        {m.body}
        {files.map((f) =>
          /^image\/(png|jpe?g|gif|webp)$/i.test(f.kind) ? (
            <Picture key={f.id} of={f} onSave={() => save.run(f)} />
          ) : (
            <Button key={f.id} size="xs" variant="link" onClick={() => save.run(f)}>
              Save the file ({f.kind || "unknown kind"})
            </Button>
          ),
        )}
      </ChatBubble>
    </>
  );
}

/** A picture of an MMS. */
function Picture({ of: f, onSave }: { of: SmsFileRow; onSave: () => void }) {
  const picture = useStored("engage__sms_file", [f.sms_id, f.id], f.file, "large");
  return <ChatPicture src={picture.data} failed={picture.isError} onOpen={onSave} />;
}

/** How many SMS a text needs, as the phone company counts. */
export function smsCount(text: string): number {
  const simple = /^[\n\r !"#$%&'()*+,\-./0-9:;<=>?@A-Z_a-z£¥èéùìòÇØøÅåΔΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/.test(text);
  const length = simple ? text.length + (text.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : text.length;
  const [one, part] = simple ? [160, 153] : [70, 67];
  return length <= one ? 1 : Math.ceil(length / part);
}

function Composer({ line, numbers, onSent }: { line: string; numbers: string[]; onSent?: (thread: string) => void }) {
  const { host } = useEngage();
  // While the number is being typed, it is no conversation yet.
  const to = onSent ? "new" : `${line} ${numbers.join()}`;
  const [text, put] = useState(() => begun.get(to) ?? "");
  const setText = (t: string) => {
    put(t);
    if (t) begun.set(to, t);
    else begun.delete(to);
  };
  // The same id if it is tried again, so it is never sent twice.
  const id = useRef(newId<"SmsRow">());
  const send = useQuickAction(() => host.call("engage.sms.send", { id: id.current, line, numbers, body: text.trim() }), ["sms"], (row) => {
    id.current = newId();
    setText("");
    onSent?.(row.thread_id);
  });
  const ready = !!text.trim() && numbers.length > 0 && !!line && !send.busy;
  const count = smsCount(text.trim());
  return (
    <Stack
      as="form"
      direction="row"
      gap="sm"
      align="end"
      padding="sm"
      divider="top"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) send.run();
      }}
    >
      <Stack grow gap="xs">
        <Textarea
          aria-label="Message"
          placeholder="Message"
          density="compact"
          height="auto"
          resize="none"
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (ready) send.run();
          }}
        />
        {count > 1 ? <Text variant="caption">{count} SMS</Text> : null}
      </Stack>
      <Button type="submit" disabled={!ready} loading={send.busy}>
        <Send /> Send
      </Button>
    </Stack>
  );
}

function NewMessage({ to, onClose, onSent }: { to: string; onClose: () => void; onSent: (thread: string) => void }) {
  const { start } = useEngage();
  const large = useLargeViewport();
  const [number, setNumber] = useState(to);
  const [line, setLine] = useState<string>((start.lines.find((l) => isOnline(l)) ?? start.lines[0])?.id ?? "");
  const numbers = number.split(/[,;]/).map((n) => n.replace(/[^\d+]/g, "")).filter((n) => /^\+?\d{3,15}$/.test(n));
  const wrong = number.trim() !== "" && !numbers.length;
  return (
    <>
      <Toolbar label="New message">
        {large ? null : (
          <IconButton size="lg" label="Back to the list" onClick={onClose}>
            <ArrowLeft />
          </IconButton>
        )}
        <Text as="h1" variant="heading">
          New message
        </Text>
        <Spacer />
      </Toolbar>
      <Stack grow padding="md" gap="md" scroll="y">
        <Field label="Number" hint="With the country code, e.g. +91 98765 43210." error={wrong ? "This is no phone number." : undefined}>
          <Input type="tel" value={number} onChange={(e) => setNumber(e.target.value)} autoFocus={!to} />
        </Field>
        {start.lines.length > 1 ? (
          <Stack gap="sm">
            <Text>Send with</Text>
            <ButtonGroup width="fit" aria-label="Send with">
              {start.lines.map((l) => (
                <Button key={l.id} type="button" variant="secondary" active={l.id === line} aria-pressed={l.id === line} onClick={() => setLine(l.id)}>
                  <ColorDot color={l.color} />
                  <Text as="span" truncate>
                    {l.sim}
                  </Text>
                </Button>
              ))}
            </ButtonGroup>
          </Stack>
        ) : null}
        {isOnline(start.lines.find((l) => l.id === line)) ? null : <Alert tone="warning">This phone is not connected right now. The message waits for it, for up to 24 hours.</Alert>}
      </Stack>
      <Composer line={line} numbers={numbers} onSent={onSent} />
    </>
  );
}
