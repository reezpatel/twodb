import {
  Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmojiMenuRow, EmojiPicker, IconButton, Markdown, Popover, PopoverAnchor, PopoverContent, Stack, Text, type ChatMessage, type SentState,
} from "@twodb/blocks";
import { CircleCheck, Copy, Ellipsis, Forward, Info, Pencil, Phone, Pin, PinOff, Reply, SmilePlus, Star, Trash2, Video } from "lucide-react";
import { useState } from "react";
import type { MessageInfo, ReactionRow } from "../api/cord.ts";
import { onlyEmoji } from "../lib/text.ts";
import { oneLine, useCord, useStore } from "../parts/context.tsx";
import { callText } from "../parts/words.ts";
import { QUICK, recentEmoji, useActions, usedEmoji, type Actions } from "./actions.tsx";
import { Attachments, isMedia, Voice } from "./Media.tsx";

/** One that nobody has got yet has no menu. */
export const isThere = (info: MessageInfo) => info.message.number !== null && !info.message.deleted_at;
export const isWritten = (info: MessageInfo) => info.message.kind === "text" || info.message.kind === "voice";
export const canSelect = (info: MessageInfo) => isThere(info) && isWritten(info);

/** `👍 2`, in the order in which they were given first. */
function groups(all: ReactionRow[]) {
  const out = new Map<string, string[]>();
  for (const r of all) out.set(r.emoji, [...(out.get(r.emoji) ?? []), r.user_id]);
  return [...out];
}

export interface ShownMessageOptions {
  info: MessageInfo;
  date: string;
  first: boolean;
  me: string;
  nameOf: (id: string) => string;
  show: { time: (at: number) => string; full: (at: number) => string; short: (at: number) => string };
  actions: Actions;
  store: { sendAgain: (id: string) => void; throwAway: (id: string) => void };
  state?: SentState;
  error?: string;
  pinned: boolean;
}

/** A message of Cord as the `ChatThread` of Blocks shows it. */
export function shownMessage({ info, date, first, me, nameOf, show, actions, store, state, error, pinned }: ShownMessageOptions): ChatMessage {
  const m = info.message;
  const mine = m.sender_id === me;
  const deleted = !!m.deleted_at;
  const names = (ids: string[]) => ids.map((id) => (id === me ? "You" : nameOf(id))).join(", ");
  const everybody = (id: string) => id === me || id === "all";
  const base = {
    id: m.id,
    authorId: m.sender_id,
    date,
    first,
    time: show.time(m.sent_at),
    dateTime: new Date(m.sent_at).toISOString(),
    timeTitle: show.full(m.sent_at),
    meta: (
      <>
        {m.via ? <Badge size="sm">{m.via}</Badge> : null}
        {info.starred ? <Star role="img" aria-label="Starred" size={12} /> : null}
        {pinned ? <Pin role="img" aria-label="Pinned" size={12} /> : null}
        {m.edited_at && !deleted ? <span>edited</span> : null}
      </>
    ),
  };
  if (deleted) {
    return {
      ...base,
      tone: "deleted",
      delivery: null,
      text: "This message was deleted",
      body: "This message was deleted",
    };
  }
  const q = info.quote;
  const voice = m.kind === "voice" ? info.attachments[0] : undefined;
  const files = m.kind === "text" && info.attachments.length > 0;
  const label = m.forwarded ? (
    <>
      <Forward aria-hidden /> Forwarded
    </>
  ) : undefined;
  const about = {
    ...base,
    delivery: mine && state && m.kind !== "call" ? state : null,
    tone: state === "failed" ? ("failed" as const) : ("normal" as const),
    label,
    quote: q
      ? {
          id: q.id,
          name: q.sender === me ? "You" : nameOf(q.sender),
          text: q.deleted ? "Deleted message" : oneLine({ ...q, deleted_at: null }, nameOf) || "File",
        }
      : undefined,
    reactions: info.reactions.length
      ? groups(info.reactions).map(([emoji, ids]) => ({
          emoji,
          count: ids.length,
          mine: ids.includes(me),
          names: names(ids),
        }))
      : undefined,
    below:
      state === "failed" ? (
        <Stack direction="row" align="center" gap="xs" wrap>
          <Text as="span" variant="danger">{error}</Text>
          <Button size="xs" variant="link" onClick={() => store.sendAgain(m.id)}>Try again</Button>
          <Button size="xs" variant="link" onClick={() => store.throwAway(m.id)}>Throw away</Button>
        </Stack>
      ) : m.kind === "call" && info.call && !["ringing", "running"].includes(info.call.state) ? (
        <CallBack video={info.call.video} />
      ) : undefined,
  };
  if (m.kind === "call" && info.call) {
    const text = callText(info.call, me);
    return { ...about, text, body: <Text as="span">{text}</Text> };
  }
  if (voice) {
    return { ...about, body: null, media: <Voice a={voice} /> };
  }
  return {
    ...about,
    media: files ? <Attachments info={info} /> : undefined,
    visual: files ? info.attachments.some(isMedia) : false,
    text: m.text || undefined,
    body: m.text ? (
      <Markdown dialect="chat" mention={(id) => (id === "all" ? "all" : nameOf(id))} me={everybody} onMention={actions.person} size={onlyEmoji(m.text) ? "lg" : "md"}>
        {m.text}
      </Markdown>
    ) : null,
  };
}

export interface MessageToolsProps {
  info: MessageInfo;
  pinned: boolean;
  writes: boolean;
  admin: boolean;
  menu: boolean;
  onMenu: (open: boolean) => void;
}

/** What can be done with a message: the most used ones as buttons, everything in the menu. */
export function MessageTools({ info, pinned, writes, admin, menu, onMenu }: MessageToolsProps) {
  const { me } = useCord();
  const actions = useActions();
  const [picker, setPicker] = useState(false);
  const m = info.message;
  const mine = m.sender_id === me.user;
  const written = isWritten(info);
  const own = info.reactions.filter((r) => r.user_id === me.user).map((r) => r.emoji);
  const pick = (emoji: string) => {
    setPicker(false);
    usedEmoji(emoji);
    actions.react(info, emoji);
  };
  return (
    <Popover open={picker} onOpenChange={setPicker}>
      <PopoverAnchor asChild>
        <IconButton label="React" onClick={() => setPicker(true)}>
          <SmilePlus />
        </IconButton>
      </PopoverAnchor>
      <PopoverContent size="auto" padding="none" align="end" aria-label="Choose an emoji" collisionPadding={8}>
        <EmojiPicker recent={[...QUICK, ...recentEmoji().filter((e) => !QUICK.includes(e))]} onPick={pick} />
      </PopoverContent>
      {writes ? (
        <IconButton label="Quote" onClick={() => actions.quote(info)}>
          <Reply />
        </IconButton>
      ) : null}
      <DropdownMenu open={menu} onOpenChange={onMenu}>
        <DropdownMenuTrigger asChild>
          <IconButton label="More">
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <EmojiMenuRow emoji={QUICK} active={own} onPick={pick} onMore={() => setTimeout(() => setPicker(true), 50)} />
          {writes ? (
            <DropdownMenuItem onSelect={() => setTimeout(() => actions.quote(info), 60)}>
              <Reply /> Quote
            </DropdownMenuItem>
          ) : null}
          {written ? (
            <DropdownMenuItem onSelect={() => actions.forward(info)}>
              <Forward /> Forward
            </DropdownMenuItem>
          ) : null}
          {m.text ? (
            <DropdownMenuItem onSelect={() => actions.copy(info)}>
              <Copy /> Copy the text
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => actions.star(info)}>
            <Star /> {info.starred ? "Take the star away" : "Star"}
          </DropdownMenuItem>
          {writes ? (
            <DropdownMenuItem onSelect={() => actions.pin(info)}>
              {pinned ? <PinOff /> : <Pin />} {pinned ? "Unpin for everybody" : "Pin for everybody"}
            </DropdownMenuItem>
          ) : null}
          {written ? (
            <DropdownMenuItem onSelect={() => actions.select(info)}>
              <CircleCheck /> Select
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => actions.info(info)}>
            <Info /> Details
          </DropdownMenuItem>
          {mine && m.kind === "text" ? (
            <DropdownMenuItem onSelect={() => actions.edit(info)}>
              <Pencil /> Edit
            </DropdownMenuItem>
          ) : null}
          {written && (mine || admin) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(info)}>
                <Trash2 /> Delete for everybody
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </Popover>
  );
}

function CallBack({ video }: { video: boolean }) {
  const actions = useActions();
  const calls = useStore((s) => !!s.overview?.calls);
  return calls ? (
    <Button size="xs" variant="outline" onClick={() => actions.call(video)}>
      {video ? <Video /> : <Phone />} Call again
    </Button>
  ) : null;
}
