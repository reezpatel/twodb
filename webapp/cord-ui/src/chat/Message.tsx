import {
  Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmojiMenuRow, EmojiPicker, IconButton, Markdown, MessageBubble, Popover, PopoverAnchor, PopoverContent, QuoteBox, ReactionChip,
  SentTicks, Text, ThreadLink, type SentState,
} from "@twodb/blocks";
import { CircleCheck, Copy, Ellipsis, Forward, Info, MessagesSquare, Pencil, Phone, Pin, PinOff, Reply, SmilePlus, Star, Trash2, Video } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { MessageInfo, ReactionRow } from "../api/cord.ts";
import { onlyEmoji } from "../lib/text.ts";
import { oneLine, toneOf, useCord, usePeople, useShows, useStore } from "../parts/context.tsx";
import { AgentBadge, Face } from "../parts/Face.tsx";
import { callText } from "../parts/words.ts";
import { QUICK, recentEmoji, useActions, usedEmoji } from "./actions.tsx";
import { Attachments, Voice } from "./Media.tsx";

export interface MessageProps {
  info: MessageInfo;
  first: boolean;
  /** Names and faces are only shown where there are more than two. */
  group: boolean;
  /** How far one's own is. */
  state?: SentState;
  error?: string;
  /** In a thread, or the message it hangs on: no way into the thread. */
  inThread?: boolean;
  pinned: boolean;
  /** Whether the user may write here at all, and is an admin. */
  writes: boolean;
  admin: boolean;
  marked: boolean;
  selecting: boolean;
  selected: boolean;
}

/** `👍 2`, in the order in which they were given first. */
function groups(all: ReactionRow[]) {
  const out = new Map<string, string[]>();
  for (const r of all) out.set(r.emoji, [...(out.get(r.emoji) ?? []), r.user_id]);
  return [...out];
}

/** One message with everything around it. */
export const Message = memo(function Message({ info, first, group, state, error, inThread, pinned, writes, admin, marked, selecting, selected }: MessageProps) {
  const { me, store } = useCord();
  const { all, nameOf } = usePeople();
  const show = useShows();
  const actions = useActions();
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const m = info.message;
  const mine = m.sender_id === me.user;
  const sender = mine ? "You" : nameOf(m.sender_id);
  const time = show.time(m.sent_at);
  const deleted = !!m.deleted_at;
  const there = m.number !== null && !deleted;
  const written = m.kind === "text" || m.kind === "voice";
  const own = info.reactions.filter((r) => r.user_id === me.user).map((r) => r.emoji);
  const names = (ids: string[]) => ids.map((id) => (id === me.user ? "You" : nameOf(id))).join(", ");
  const everybody = useMemo(() => (id: string) => id === me.user || id === "all", [me.user]);
  const pick = (emoji: string) => {
    setPicker(false);
    usedEmoji(emoji);
    actions.react(info, emoji);
  };

  const tools = there ? (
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
      {inThread ? null : (
        <IconButton label="Reply in thread" onClick={() => actions.thread(info)}>
          <MessagesSquare />
        </IconButton>
      )}
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <IconButton label="More">
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          <EmojiMenuRow emoji={QUICK} active={own} onPick={pick} onMore={() => setTimeout(() => setPicker(true), 50)} />
          {writes ? (
            <DropdownMenuItem onSelect={() => actions.quote(info)}>
              <Reply /> Quote
            </DropdownMenuItem>
          ) : null}
          {inThread ? null : (
            <DropdownMenuItem onSelect={() => actions.thread(info)}>
              <MessagesSquare /> Reply in thread
            </DropdownMenuItem>
          )}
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
  ) : null;

  const q = info.quote;
  const voice = !deleted && m.kind === "voice" ? info.attachments[0] : undefined;
  const files = !deleted && m.kind === "text" && info.attachments.length > 0;
  const body = deleted ? (
    "This message was deleted"
  ) : m.kind === "call" && info.call ? (
    <Text as="span">{callText(info.call, me.user)}</Text>
  ) : voice ? (
    <Voice a={voice} />
  ) : m.text ? (
    <Markdown dialect="chat" mention={(id) => (id === "all" ? "all" : nameOf(id))} me={everybody} onMention={actions.person} size={onlyEmoji(m.text) ? "lg" : "md"}>
      {m.text}
    </Markdown>
  ) : undefined;
  const thread = info.thread;
  return (
    <MessageBubble
      label={`${sender}, ${time}`}
      side={mine ? "mine" : "theirs"}
      first={first}
      avatar={group && !mine ? first ? <Face id={m.sender_id} size="sm" /> : null : undefined}
      author={group && !mine && first ? { name: sender, tone: toneOf(m.sender_id), badge: <AgentBadge person={all.get(m.sender_id)} />, onOpen: () => actions.person(m.sender_id) } : undefined}
      forwarded={m.forwarded && !deleted}
      inThread={m.thread_id && !inThread ? () => actions.thread(info) : undefined}
      quote={
        q && !deleted ? (
          <QuoteBox name={q.sender === me.user ? "You" : nameOf(q.sender)} tone={toneOf(q.sender)} onOpen={() => actions.jump(q.id)}>
            {q.deleted ? "Deleted message" : oneLine({ ...q, deleted_at: null }, nameOf) || "File"}
          </QuoteBox>
        ) : undefined
      }
      media={files ? <Attachments info={info} /> : undefined}
      tone={deleted ? "deleted" : state === "failed" ? "failed" : "normal"}
      meta={
        <>
          {m.via ? <Badge size="sm">{m.via}</Badge> : null}
          {info.starred ? <Star role="img" aria-label="Starred" size={12} /> : null}
          {pinned ? <Pin role="img" aria-label="Pinned" size={12} /> : null}
          {m.edited_at && !deleted ? <span>edited</span> : null}
          <time dateTime={new Date(m.sent_at).toISOString()} title={show.full(m.sent_at)}>
            {time}
          </time>
          {mine && state && !deleted && m.kind !== "call" ? <SentTicks state={state} /> : null}
        </>
      }
      reactions={info.reactions.length && !deleted ? groups(info.reactions).map(([emoji, ids]) => <ReactionChip key={emoji} emoji={emoji} count={ids.length} mine={ids.includes(me.user)} names={names(ids)} onPress={() => actions.react(info, emoji)} />) : undefined}
      thread={
        state === "failed" ? (
          <>
            <Text as="span" variant="danger">{error} </Text>
            <Button size="xs" variant="link" onClick={() => store.sendAgain(m.id)}>Try again</Button>
            <Button size="xs" variant="link" onClick={() => store.throwAway(m.id)}>Throw away</Button>
          </>
        ) : m.kind === "call" && info.call && !["ringing", "running"].includes(info.call.state) && !inThread ? (
          <CallBack video={info.call.video} />
        ) : thread && thread.replies && !inThread && !m.thread_id ? (
          <ThreadLink replies={thread.replies} time={show.short(thread.last_at)} unread={thread.unread} people={thread.people.map((p) => <Face key={p} id={p} size="xs" />)} onOpen={() => actions.thread(info)} />
        ) : undefined
      }
      marked={marked}
      selected={selected}
      tools={tools}
      busy={menu || picker}
      onMenu={there ? () => setMenu(true) : undefined}
      onSwipe={there && writes ? () => actions.quote(info) : undefined}
      onSelect={selecting && there && written ? () => actions.select(info) : undefined}
    >
      {body}
    </MessageBubble>
  );
});

function CallBack({ video }: { video: boolean }) {
  const actions = useActions();
  const calls = useStore((s) => !!s.overview?.calls);
  return calls ? (
    <Button size="xs" variant="outline" onClick={() => actions.call(video)}>
      {video ? <Video /> : <Phone />} Call again
    </Button>
  ) : null;
}
