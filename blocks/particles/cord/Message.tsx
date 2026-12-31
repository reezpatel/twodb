import { CircleCheck, Copy, Download, Ellipsis, Forward, Info, MessagesSquare, Pencil, Phone, Pin, PinOff, Reply, RotateCw, SmilePlus, Star, Trash2, Video } from "lucide-react";
import { useState } from "react";
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmojiMenuRow, EmojiPicker, IconButton, Markdown, Popover, PopoverAnchor, PopoverContent, Stack, Text, ThreadLink, type ChatAttachment, type ChatMessage,
} from "../../src";
import { loudness, ME, personOf, recording, root } from "./mock";
import { callText, Face, mayNotWrite, oneLine, whenOf, youOr } from "./show";
import { withNames, type Cord } from "./store";
import type { Attachment, Chat, Message } from "./types";

/** Six are offered first. */
export const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const onlyEmoji = (text: string) => /^(?:\p{Extended_Pictographic}[\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]*\s*){1,3}$/u.test(text);
/** One that nobody has got yet has no menu. */
export const isThere = (m: Message) => !m.deleted && m.kind !== "notice" && m.state !== "failed" && m.state !== "waiting";
const isWritten = (m: Message) => !m.kind || m.kind === "text" || m.kind === "voice";
export const canSelect = (m: Message) => isThere(m) && isWritten(m);

function fileOf({ toast, setQuery }: Cord, f: Attachment): ChatAttachment {
  const later = () => toast(f.error ? "It would be sent again." : "It would be saved.", "info");
  return {
    ...f, type: f.kind, kind: f.src ? "image" : "file",
    onOpen: f.src ? () => setQuery({ view: f.id }) : undefined,
    onCancel: f.progress === undefined ? undefined : () => toast("The picture would not be sent.", "info"),
    actions: <IconButton label={f.error ? `Send ${f.name} again` : `Save ${f.name}`} onClick={later}>{f.error ? <RotateCw /> : <Download />}</IconButton>,
  };
}

/** A message of Cord as the `ChatThread` of Blocks shows it. */
export function shown(cord: Cord, chat: Chat, m: Message, inThread: boolean): ChatMessage {
  const { go, toChat, send, setQuery, call } = cord;
  const base = { id: m.id, authorId: m.by, time: m.time, date: m.day };
  if (m.kind === "notice") return { ...base, notice: true, body: m.text };
  if (m.deleted) return { ...base, tone: "deleted", text: "Deleted", body: "This message was deleted", delivery: null };
  const thread = () => toChat(chat.id, `/thread/${m.thread ?? m.id}`);
  const person = (id: string) => {
    const p = personOf(id);
    if (p) go(`${root}/person/${p.id}`);
  };
  const quoted = m.quote ? chat.messages.find((x) => x.id === m.quote) : undefined;
  const replies = inThread ? [] : chat.messages.filter((r) => r.thread === m.id);
  const about = {
    ...base,
    delivery: m.state ?? null,
    tone: m.state === "failed" ? "failed" as const : undefined,
    quote: quoted ? { id: quoted.id, name: youOr(quoted.by), text: oneLine(quoted) } : undefined,
    reactions: m.reactions?.map((r) => ({ emoji: r.emoji, count: r.by.length, mine: r.by.includes(ME), names: r.by.map(youOr).join(", ") })),
    label: m.forwarded ? <><Forward aria-hidden /> Forwarded</> : m.thread && !inThread ? <Button size="xs" variant="link" onClick={thread}><MessagesSquare /> In a thread</Button> : undefined,
    meta: (
      <>
        {m.starred ? <Star role="img" aria-label="Starred" size={12} /> : null}
        {m.pinned ? <Pin role="img" aria-label="Pinned" size={12} /> : null}
        {m.edited ? <span>edited</span> : null}
      </>
    ),
    below:
      m.state === "failed" ? (
        <Stack direction="row" align="center" gap="xs" wrap>
          <Text as="span" variant="danger">The server did not take it.</Text>
          <Button size="xs" variant="link" onClick={() => (send(chat.id, { text: m.text }), setQuery({ state: null }))}>Try again</Button>
          <Button size="xs" variant="link" onClick={() => setQuery({ state: null })}>Throw away</Button>
        </Stack>
      ) : m.kind === "call" ? (
        <Button size="xs" variant="outline" onClick={() => call(chat.id, m.call!.video)}>{m.call!.video ? <Video /> : <Phone />} Call again</Button>
      ) : replies.length ? (
        <ThreadLink replies={replies.length} time={whenOf(replies.at(-1)!)} unread={chat.threadNews?.[m.id]} people={[...new Set(replies.map((r) => r.by))].slice(0, 3).map((p) => <Face key={p} id={p} size="xs" />)} onOpen={thread} />
      ) : undefined,
  };
  if (m.kind === "call") return { ...about, text: callText(m.call!, m.by === ME), body: callText(m.call!, m.by === ME) };
  if (m.kind === "voice") return { ...about, body: null, attachments: [{ id: m.id, name: "Voice message", kind: "audio", duration: m.millis, loudness, load: () => recording(m.millis!) }] };
  return {
    ...about,
    text: m.text,
    body: <Markdown dialect="chat" mention={(id) => (id === "all" ? "all" : personOf(id)?.name)} me={(id) => id === "all" || personOf(id)?.id === ME} onMention={person} size={onlyEmoji(m.text ?? "") ? "lg" : "md"}>{m.text ?? ""}</Markdown>,
    attachments: m.files?.map((f) => fileOf(cord, f)),
  };
}

export interface MessageToolsProps {
  cord: Cord;
  chat: Chat;
  m: Message;
  inThread: boolean;
  menu: boolean;
  onMenu: (open: boolean) => void;
  onSelect: () => void;
  onQuote: () => void;
  onEdit: () => void;
}
/** What can be done with a message: the most used ones as buttons, everything in the menu. */
export function MessageTools({ cord, chat, m, inThread, menu, onMenu, onSelect, onQuote, onEdit }: MessageToolsProps) {
  const { change, react, setQuery, toast, toChat } = cord;
  const [picker, setPicker] = useState(false);
  const mine = m.by === ME;
  const admin = chat.admins.includes(ME);
  const writes = !mayNotWrite(chat);
  const kind = m.kind ?? "text";
  const written = isWritten(m);
  const pick = (emoji: string) => {
    setPicker(false);
    react(chat.id, m.id, emoji);
  };
  const thread = () => toChat(chat.id, `/thread/${m.thread ?? m.id}`);
  const ask = (dialog: string) => setQuery({ dialog, message: m.id });
  const copy = () => {
    void navigator.clipboard?.writeText(withNames(m.text!));
    toast("Copied");
  };
  return (
    <Popover open={picker} onOpenChange={setPicker}>
      <PopoverAnchor asChild>
        <IconButton label="React" onClick={() => setPicker(true)}><SmilePlus /></IconButton>
      </PopoverAnchor>
      <PopoverContent size="auto" padding="none" align="end" aria-label="Choose an emoji" collisionPadding={8}>
        <EmojiPicker recent={QUICK} onPick={pick} />
      </PopoverContent>
      {writes ? <IconButton label="Quote" onClick={onQuote}><Reply /></IconButton> : null}
      {inThread ? null : <IconButton label="Reply in thread" onClick={thread}><MessagesSquare /></IconButton>}
      <DropdownMenu open={menu} onOpenChange={onMenu}>
        <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <EmojiMenuRow emoji={QUICK} active={m.reactions?.filter((r) => r.by.includes(ME)).map((r) => r.emoji)} onPick={pick} onMore={() => setTimeout(() => setPicker(true), 50)} />
          {/* The menu gives the keyboard back to its button first. */}
          {writes ? <DropdownMenuItem onSelect={() => setTimeout(onQuote, 60)}><Reply /> Quote</DropdownMenuItem> : null}
          {inThread ? null : <DropdownMenuItem onSelect={thread}><MessagesSquare /> Reply in thread</DropdownMenuItem>}
          {written ? <DropdownMenuItem onSelect={() => ask("forward")}><Forward /> Forward</DropdownMenuItem> : null}
          {m.text ? <DropdownMenuItem onSelect={copy}><Copy /> Copy the text</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => change(chat.id, m.id, () => ({ starred: !m.starred }))}><Star /> {m.starred ? "Take the star away" : "Star"}</DropdownMenuItem>
          {writes ? <DropdownMenuItem onSelect={() => change(chat.id, m.id, () => ({ pinned: !m.pinned }))}>{m.pinned ? <PinOff /> : <Pin />} {m.pinned ? "Unpin for everybody" : "Pin for everybody"}</DropdownMenuItem> : null}
          {written ? <DropdownMenuItem onSelect={onSelect}><CircleCheck /> Select</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => ask("details")}><Info /> Details</DropdownMenuItem>
          {mine && kind === "text" ? <DropdownMenuItem onSelect={() => setTimeout(onEdit, 60)}><Pencil /> Edit</DropdownMenuItem> : null}
          {written && (mine || admin) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => ask("delete-message")}><Trash2 /> Delete for everybody</DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </Popover>
  );
}
