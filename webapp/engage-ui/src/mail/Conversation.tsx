import {
  Alert, Avatar, Badge, Button, Disclosure, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, HtmlFrame, IconButton, MessageCard, Prose, Spacer, Stack, Tag, Text, Toolbar,
  useLargeViewport,
} from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Forward, MoreHorizontal, Paperclip, Reply, ReplyAll } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AttachmentRow, MessageBodyRow, MessageRow, ThreadDetails, ThreadInfo } from "../api/engage.ts";
import type { Id } from "../api/client.ts";
import { answerTo, doubt, nameOf, wholeName } from "../lib/people.ts";
import { useEngage } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { useKeys } from "../parts/keys.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { useToasts } from "../parts/toasts.tsx";
import { useWrite } from "../write/open.tsx";
import { ActionBar } from "./ActionBar.tsx";
import { threadKey, useThreadActions } from "./data.ts";
import { Files } from "./Files.tsx";
import { InviteBox } from "./InviteBox.tsx";
import { allowPictures, useAllowed, usePictures } from "./pictures.ts";

export function Conversation({ id, onClose, onMoved }: { id: string; onClose: () => void; onMoved: (threads: ThreadInfo[]) => void }) {
  const { host } = useEngage();
  const [older, setOlder] = useState(false);
  const details = useQuery({
    queryKey: threadKey(id),
    queryFn: () => host.call("engage.thread.get", { id: id as Id<"ThreadRow">, older_texts: older }),
  });
  const { refetch } = details;
  useEffect(() => {
    if (older) void refetch();
  }, [older, refetch]);
  return <Loaded of={details}>{(d) => <Opened key={id} of={d} onOlder={() => setOlder(true)} onClose={onClose} onMoved={onMoved} />}</Loaded>;
}

function Opened({ of: d, onOlder, onClose, onMoved }: { of: ThreadDetails; onOlder: () => void; onClose: () => void; onMoved: (threads: ThreadInfo[]) => void }) {
  const { start } = useEngage();
  const large = useLargeViewport();
  const { answer } = useWrite();
  const actions = useThreadActions(onMoved);
  const { info, messages } = d;
  const shown = messages.filter((m) => !m.trashed);
  const last = shown.at(-1) ?? messages.at(-1);

  // Reading it marks it as read, also when an answer comes in meanwhile. Not again after "unread".
  const seen = useRef(0);
  const { change } = actions;
  useEffect(() => {
    if (!info.unread || seen.current >= info.thread.last_in_at) return;
    seen.current = info.thread.last_in_at;
    change([info], { read: true });
  }, [info, change]);
  // It was read already when it was opened.
  useEffect(() => {
    seen.current = Math.max(seen.current, info.unread ? 0 : info.thread.last_in_at);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only at the start
  }, []);

  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(last ? [last.id] : []));
  const newest = useRef(last?.id);
  useEffect(() => {
    if (!last || newest.current === last.id) return;
    newest.current = last.id;
    setOpen((o) => new Set([...o, last.id]));
  }, [last]);
  const toggle = (m: MessageRow) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(m.id)) n.add(m.id);
      return n;
    });

  const reply = (kind: "one" | "all" | "forward") => () => (last ? void answer(kind, last, d) : false);
  useKeys({ r: reply("one"), a: reply("all"), f: reply("forward") });
  const labels = start.labels.filter((l) => info.labels.includes(l.id));
  const trashed = messages.length - shown.length;
  return (
    <>
      <Toolbar label="This conversation">
        {large ? null : (
          <IconButton size="lg" label="Back to the list" onClick={onClose}>
            <ArrowLeft />
          </IconButton>
        )}
        <Spacer />
        <ActionBar threads={[info]} actions={actions} onUnread={onClose} />
      </Toolbar>
      <Stack grow scroll="y" gap="md" padding="md">
        <Stack direction="row" gap="sm" align="center" wrap>
          <Text as="h2" variant="title" wrap="anywhere">
            {info.thread.subject || "No subject"}
          </Text>
          {info.thread.place !== "inbox" ? <Badge size="sm">{{ archive: "Archive", spam: "Spam", trash: "Trash" }[info.thread.place] ?? info.thread.place}</Badge> : null}
          {labels.map((l) => (
            <Tag key={l.id} color={l.color} onRemove={() => actions.change([info], { remove: [l.id] }, `“${l.name}” removed`)} removeLabel={`Remove the label ${l.name}`}>
              {l.name}
            </Tag>
          ))}
        </Stack>
        {(shown.length ? shown : messages).map((m) => (
          <Message
            key={m.id}
            of={m}
            details={d}
            body={d.bodies.find((b) => b.id === m.id)}
            attachments={d.attachments}
            open={open.has(m.id)}
            onToggle={messages.length > 1 ? () => toggle(m) : undefined}
            onOlder={onOlder}
          />
        ))}
        {trashed > 0 && shown.length ? (
          <Disclosure label={trashed === 1 ? "1 mail in the trash" : `${trashed} mails in the trash`}>
            {messages.filter((m) => m.trashed).map((m) => (
              <Message key={m.id} of={m} details={d} body={d.bodies.find((b) => b.id === m.id)} attachments={d.attachments} open={open.has(m.id)} onToggle={() => toggle(m)} onOlder={onOlder} />
            ))}
          </Disclosure>
        ) : null}
        <Drafts of={d} />
        {last ? (
          <Stack direction="row" gap="sm" wrap>
            <Button variant="secondary" onClick={reply("one")}>
              <Reply /> Answer
            </Button>
            {hasOthers(last) ? (
              <Button variant="secondary" onClick={reply("all")}>
                <ReplyAll /> Answer all
              </Button>
            ) : null}
            <Button variant="secondary" onClick={reply("forward")}>
              <Forward /> Forward
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </>
  );
}
const hasOthers = (m: MessageRow) => m.recipients.length + m.cc.length > 1;

/** Answers that were begun but not sent. */
function Drafts({ of: d }: { of: ThreadDetails }) {
  const { show } = useEngage();
  const { open } = useWrite();
  return d.drafts.map((x) => (
    <Alert key={x.id} tone={x.state === "failed" || x.state === "unsure" ? "danger" : "info"} action={{ label: "Open", onClick: () => open(x.id) }}>
      {x.state === "queued" ? `An answer is sent ${x.send_at ? show.full(x.send_at) : "soon"}.` : x.state === "sending" ? "An answer is being sent." : x.problem ?? `You began an answer ${show.full(x.edited_at)}.`}
    </Alert>
  ));
}

interface MessageProps {
  of: MessageRow;
  details: ThreadDetails;
  body: MessageBodyRow | undefined;
  /** Of all mails. */
  attachments: AttachmentRow[];
  open: boolean;
  onToggle?: () => void;
  onOlder: () => void;
}

function Message({ of: m, details, body, attachments, open, onToggle, onOlder }: MessageProps) {
  // The same list as long as nothing changed, otherwise the pictures would be asked for again and again.
  const files = useMemo(() => attachments.filter((a) => a.message_id === m.id), [attachments, m.id]);
  const { host, show, mine } = useEngage();
  const { answer } = useWrite();
  const { toast } = useToasts();
  const [ask, setAsk] = useState<"unsubscribe" | "block">();
  const from = m.direction === "out" ? "Me" : nameOf(m.sender);
  const people = [...m.recipients, ...m.cc].map((p) => (mine.includes(p.address.toLowerCase()) ? "me" : nameOf(p)));
  const hidden = m.bcc.length ? `, hidden: ${m.bcc.map(nameOf).join(", ")}` : "";
  const trash = useQuickAction((back: boolean) => host.call("engage.message.trash", { id: m.id, back }), ["mail"], (_, back) =>
    toast(back ? "The mail is out of the trash." : "The mail is in the trash.", { action: { label: "Undo", run: () => trash.run(!back) } }),
  );
  const original = useQuickAction(async () => host.openFile(await host.call("engage.message.original", { id: m.id })), []);
  useEffect(() => {
    if (open && !body) onOlder();
  }, [open, body, onOlder]);
  const all = answerTo(m, true, mine);
  return (
    <MessageCard
      label={`mail from ${from}, ${show.full(m.at)}`}
      media={<Avatar name={from === "Me" ? "Me" : nameOf(m.sender)} size="sm" />}
      title={from}
      about={`${m.direction === "in" && m.sender.name ? `${m.sender.address} · ` : ""}to ${people.join(", ") || "nobody"}${hidden}`}
      time={open ? show.full(m.at) : show.short(m.at)}
      marks={files.some((f) => !f.content_id) ? <Paperclip aria-label="With files" /> : null}
      snippet={m.snippet}
      open={open}
      onToggle={onToggle}
      actions={
        <>
          <IconButton label="Answer this mail" onClick={() => void answer("one", m, details)}>
            <Reply />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More for this mail">
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {all.recipients.length + all.cc.length > 1 ? <DropdownMenuItem onSelect={() => void answer("all", m, details)}>Answer all</DropdownMenuItem> : null}
              <DropdownMenuItem onSelect={() => void answer("forward", m, details)}>Forward</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => trash.run(m.trashed)}>{m.trashed ? "Take out of the trash" : "Move this mail to the trash"}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => original.run()}>Save the original</DropdownMenuItem>
              {m.direction === "in" ? (
                <>
                  <DropdownMenuSeparator />
                  {m.unsubscribe ? <DropdownMenuItem onSelect={() => setAsk("unsubscribe")}>Unsubscribe</DropdownMenuItem> : null}
                  <DropdownMenuItem onSelect={() => setAsk("block")}>Block {m.sender.address}</DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {open ? <Body m={m} body={body} files={files} onUnsubscribe={m.unsubscribe && m.direction === "in" ? () => setAsk("unsubscribe") : undefined} /> : null}
      {ask === "unsubscribe" ? (
        <AskDialog title="Unsubscribe?" submit="Unsubscribe" danger={false} areas={[]} onClose={() => setAsk(undefined)} run={() => host.call("engage.message.unsubscribe", { id: m.id })} done="You are unsubscribed.">
          {nameOf(m.sender)} learns that you do not want these mails any more. Block a sender you do not know instead.
        </AskDialog>
      ) : null}
      {ask === "block" ? (
        <AskDialog title={`Block ${m.sender.address}?`} submit="Block" areas={["mail"]} onClose={() => setAsk(undefined)} run={() => host.call("engage.sender.save", { address: m.sender.address, blocked: true, show_images: null })} done={`${m.sender.address} is blocked.`}>
          New mails from this address go to spam.
        </AskDialog>
      ) : null}
    </MessageCard>
  );
}

function Body({ m, body, files, onUnsubscribe }: { m: MessageRow; body: MessageBodyRow | undefined; files: AttachmentRow[]; onUnsubscribe?: () => void }) {
  const { host } = useEngage();
  const { mailto } = useWrite();
  const warning = doubt(m);
  const allowed = useAllowed(m.sender.address);
  const [once, setOnce] = useState(false);
  const internet = once || allowed || m.direction === "out";
  const picture = usePictures(m, files, internet);
  const always = useQuickAction(() => host.call("engage.sender.save", { address: m.sender.address, show_images: true, blocked: null }), [], () => allowPictures(m.sender.address));
  if (!body) return <Text variant="muted">Loading…</Text>;
  const waiting = !internet && !!body.html && /\bdata-src=["']?https?:/i.test(body.html);
  const inText = (f: AttachmentRow) => !!f.content_id && !!body.html?.includes(f.content_id.replace(/^<|>$/g, ""));
  return (
    <>
      {warning ? (
        <Alert tone="danger" icon title="Be careful">
          {warning}
        </Alert>
      ) : null}
      {m.invite ? <InviteBox of={m.invite} /> : null}
      {waiting ? (
        <Stack direction="row" gap="sm" align="center" wrap>
          <Text variant="caption">Pictures from the internet are not shown.</Text>
          <Button size="xs" variant="soft" onClick={() => setOnce(true)}>
            Show them
          </Button>
          {warning ? null : (
            <Button size="xs" variant="soft" disabled={always.busy} onClick={() => always.run()}>
              Always for this sender
            </Button>
          )}
        </Stack>
      ) : null}
      {body.html ? <HtmlFrame title={`Text of the mail from ${wholeName(m.sender)}`} html={body.html} fold picture={picture} onMailto={mailto} /> : <Prose>{body.text}</Prose>}
      {body.cut ? <Alert tone="info">This mail is very long. Save the original to see all of it.</Alert> : null}
      <Files files={files.filter((f) => !inText(f))} />
      {onUnsubscribe ? (
        <Stack direction="row">
          <Button size="xs" variant="link" onClick={onUnsubscribe}>
            Unsubscribe
          </Button>
        </Stack>
      ) : null}
    </>
  );
}
