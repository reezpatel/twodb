import { useSettled } from "@twodb/app-kit";
import { Badge, Button, ChoiceChips, EmptyState, IconButton, Input, OpenRow, OpenRows, Select, Stack } from "@twodb/blocks";
import { MessagesSquare, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search, Star, StarOff, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { ChatInfo, MessageInfo } from "../api/cord.ts";
import { describe, oneLine, useCord, usePeople, useRun, useShows, useStore } from "../parts/context.tsx";
import { ChatFace } from "../parts/Face.tsx";
import { Head } from "../parts/Head.tsx";
import { Listing } from "../parts/Listing.tsx";
import { MessageRows } from "../parts/MessageRows.tsx";
import { useGo } from "../parts/nav.ts";
import { usePages } from "../parts/pages.ts";
import { callText } from "../parts/words.ts";
import { byTime } from "../chats/order.ts";

const messagesOf = (q: { data?: { pages: { messages: MessageInfo[] }[] } }) => q.data?.pages.flatMap((p) => p.messages) ?? [];

/** All threads the user follows. */
export function ThreadsPage() {
  const go = useGo();
  const { me } = useCord();
  const { all } = usePeople();
  const chats = useStore((s) => s.chats);
  const show = useShows();
  const [only, setOnly] = useState<"all" | "unread">("all");
  const list = usePages("threads", "cord.thread.list", { unread: only === "unread" });
  // The unread ones first; the server gives the latest first.
  const messages = messagesOf(list).toSorted((a, b) => Number(!!b.thread?.unread) - Number(!!a.thread?.unread));
  const { nameOf } = usePeople();
  return (
    <>
      <Head title="Threads" level={1} />
      <Stack padding="sm">
        <ChoiceChips label="Which threads" value={only} onChange={setOnly} options={[{ value: "all", label: "All I follow" }, { value: "unread", label: "Unread" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Listing of={list} isEmpty={!messages.length} empty={only === "unread" ? <EmptyState title="Everything is read" /> : <EmptyState icon={<MessagesSquare />} title="No threads yet" description="Those you begin, write in or are mentioned in are here." />}>
          <OpenRows label="Threads">
            {messages.map((m) => {
              const chat = chats.get(m.message.chat_id);
              const t = m.thread;
              return (
                <OpenRow
                  key={m.message.id}
                  title={`${m.message.sender_id === me.user ? "You" : nameOf(m.message.sender_id)}: ${textOf(m, nameOf)}`}
                  description={[chat && describe(chat, me.user, all).title, t?.replies ? `${t.replies} ${t.replies === 1 ? "reply" : "replies"}, last from ${t.people[0] === me.user ? "you" : nameOf(t.people[0] ?? "")}` : "No replies yet"].filter(Boolean).join(" · ")}
                  media={chat ? <ChatFace chat={chat} /> : undefined}
                  time={show.short(t?.last_at || m.message.sent_at)}
                  unread={!!t?.unread}
                  actions={t?.unread ? <Badge size="sm" tone="info">{t.unread} new</Badge> : undefined}
                  onOpen={() => go.thread(m.message.chat_id, m.message.id)}
                />
              );
            })}
          </OpenRows>
        </Listing>
      </Stack>
    </>
  );
}
const textOf = (m: MessageInfo, nameOf: (id: string) => string) => oneLine(m.message, nameOf, m.attachments);

export function StarredPage() {
  const { store } = useCord();
  const run = useRun();
  const go = useGo();
  const list = usePages("starred", "cord.message.starred", {});
  const messages = messagesOf(list);
  return (
    <>
      <Head title="Starred" level={1} onBack={() => go.to("/")} />
      <Stack grow scroll="y">
        <Listing of={list} isEmpty={!messages.length} empty={<EmptyState icon={<Star />} title="Nothing has a star" description="Give one to a message to find it again. Only you see it." />}>
          <MessageRows
            label="Starred messages"
            messages={messages}
            actions={(m) => (
              <IconButton label="Take the star away" onClick={() => run(() => store.star(m, false))}>
                <StarOff />
              </IconButton>
            )}
          />
        </Listing>
      </Stack>
    </>
  );
}

export function CallsPage({ onCall }: { onCall: (chat: ChatInfo, video: boolean) => void }) {
  const { me } = useCord();
  const { all } = usePeople();
  const chats = useStore((s) => s.chats);
  const calls = useStore((s) => !!s.overview?.calls);
  const show = useShows();
  const go = useGo();
  const [only, setOnly] = useState<"all" | "missed">("all");
  const list = usePages("calls", "cord.call.list", { missed: only === "missed" });
  const found = list.data?.pages.flatMap((p) => p.calls) ?? [];
  return (
    <>
      <Head title="Calls" level={1} />
      <Stack padding="sm">
        <ChoiceChips label="Which calls" value={only} onChange={setOnly} options={[{ value: "all", label: "All" }, { value: "missed", label: "Missed" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Listing of={list} isEmpty={!found.length} empty={<EmptyState icon={<Phone />} title={only === "missed" ? "No missed calls" : "No calls yet"} description={calls ? "Call somebody from the chat with them." : "This server cannot do calls."} />}>
          <OpenRows label="Calls">
            {found.map((c) => {
              const chat = chats.get(c.chat_id);
              const missed = c.by !== me.user && ["missed", "cancelled", "busy"].includes(c.state);
              const title = chat ? describe(chat, me.user, all).title : "Somebody";
              return (
                <OpenRow
                  key={c.id}
                  title={title}
                  description={callText(c, me.user)}
                  media={missed ? <PhoneMissed /> : c.by === me.user ? <PhoneOutgoing /> : <PhoneIncoming />}
                  time={show.short(c.started_at)}
                  onOpen={() => chat && go.chat(c.chat_id)}
                  actions={
                    calls && chat ? (
                      <IconButton label={`Call ${title}`} size="lg" onClick={() => onCall(chat, c.video)}>
                        {c.video ? <Video /> : <Phone />}
                      </IconButton>
                    ) : undefined
                  }
                />
              );
            })}
          </OpenRows>
        </Listing>
      </Stack>
    </>
  );
}

/** `/search?text=..&chat=..&by=..` */
export function SearchPage() {
  const { me } = useCord();
  const { all, others, nameOf } = usePeople();
  const chats = useStore((s) => s.chats);
  const go = useGo();
  const [query, setQuery] = useSearchParams();
  const get = (name: string) => query.get(name) ?? "";
  const [asked, chat, by] = [get("text"), get("chat"), get("by")];
  const [text, setText] = useState(asked);
  const settled = useSettled(text.trim(), 300);
  const put = (name: string, value: string) =>
    setQuery(
      (q) => {
        if (value) q.set(name, value);
        else q.delete(name);
        return new URLSearchParams(q);
      },
      { replace: true },
    );
  useEffect(() => {
    if (settled !== asked) put("text", settled);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after typing
  }, [settled]);
  const on = !!asked || !!by;
  const list = usePages("search", "cord.search", { text: asked, chat: chat || null, sender: by || null }, on);
  const messages = messagesOf(list);
  return (
    <>
      <Head title="Search" level={1} onBack={() => (chat ? go.chat(chat) : go.to("/"))} />
      <Stack padding="sm" gap="sm" divider="bottom">
        <Input type="search" aria-label="Search messages" placeholder="Words in messages" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        <Stack direction="row" gap="sm">
          <Select aria-label="In which chat" size="compact" searchable value={chat} onValueChange={(v) => put("chat", v)} options={[{ value: "", label: "All chats" }, ...[...chats.values()].sort(byTime).map((c) => ({ value: c.chat.id, label: describe(c, me.user, all).title }))]} />
          <Select aria-label="From whom" size="compact" searchable value={by} onValueChange={(v) => put("by", v)} options={[{ value: "", label: "From anybody" }, { value: me.user, label: `${nameOf(me.user)} (you)` }, ...others.map((p) => ({ value: p.id, label: p.name }))]} />
        </Stack>
      </Stack>
      <Stack grow scroll="y">
        {on ? (
          <Listing of={list} isEmpty={!messages.length} empty={<EmptyState icon={<Search />} title="Nothing found" description="All words have to be in the message." />}>
            <MessageRows label="Found" messages={messages} />
          </Listing>
        ) : (
          <EmptyState icon={<Search />} title="Search all messages" description="Of all chats you are in, or of one of them." />
        )}
      </Stack>
    </>
  );
}
export const CallButtons = ({ chat, onCall }: { chat: ChatInfo; onCall: (chat: ChatInfo, video: boolean) => void }) => (
  <>
    <Button variant="secondary" onClick={() => onCall(chat, false)}>
      <Phone /> Call
    </Button>
    <Button variant="secondary" onClick={() => onCall(chat, true)}>
      <Video /> Video call
    </Button>
  </>
);
