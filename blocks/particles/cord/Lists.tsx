import { Archive, Ellipsis, MessageSquarePlus, MessagesSquare, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search, Video } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ChatRow, ChoiceChips, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, EmptyState, IconButton, Input, OpenRow, OpenRows, SentTicks, Stack, Text } from "../../src";
import { ChatMenu } from "./ChatMenu";
import { calls, ME, root } from "./mock";
import { AgentBadge, callText, ChatFace, firstName, Loaded, oneLine, otherOf, pinnedFirst, typingText, whenOf, youOr } from "./show";
import { useCord } from "./store";
import type { Chat } from "./types";

type Filter = "all" | "unread" | "groups" | "archive";

/** All chats, the latest first. */
export function ChatList({ open }: { open?: string }) {
  const { chats, state, query, setQuery, go, toChat } = useCord();
  const [text, setText] = useState("");
  const filter = (query.get("filter") ?? "all") as Filter;
  const word = text.trim().toLowerCase();
  const archived = chats.filter((c) => c.archived).length;
  const shown = (state === "empty" ? [] : chats)
    .filter((c) => (word ? c.title.toLowerCase().includes(word) : !!c.archived === (filter === "archive")))
    .filter((c) => word || (filter === "unread" ? c.unread || c.marked || c.id === open : filter !== "groups" || c.kind === "group"))
    .toSorted(pinnedFirst);
  const nothing =
    filter === "unread" ? <EmptyState title="Everything is read" />
    : filter === "archive" ? <EmptyState icon={<Archive />} title="The archive is empty" />
    : filter === "groups" ? <EmptyState title="No groups yet" action={<Button onClick={() => setQuery({ dialog: "new-group" })}>New group</Button>} />
    : <EmptyState icon={<MessagesSquare />} title="No chats yet" description="Write to anybody in this workspace." action={<Button onClick={() => setQuery({ dialog: "new-chat" })}><MessageSquarePlus /> New chat</Button>} />;
  return (
    <>
      <Stack gap="sm" padding="sm">
        <Input type="search" aria-label="Find a chat" placeholder="Find a chat" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && shown[0] && (toChat(shown[0].id), setText(""))} />
        {word ? null : (
          <ChoiceChips<Filter>
            label="Which chats"
            value={filter}
            onChange={(f) => setQuery({ filter: f === "all" ? null : f })}
            options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread" }, { value: "groups", label: "Groups" }, ...(archived ? [{ value: "archive" as const, label: `Archive ${archived}` }] : [])]}
          />
        )}
      </Stack>
      <Stack as="nav" grow scroll="y" padding="sm" aria-label="Chats">
        <Loaded what="The chats">
          {shown.map((c) => <Entry key={c.id} chat={c} active={c.id === open} />)}
          {word ? (
            <Button variant="ghost" align="start" width="full" onClick={() => go(`${root}/search?text=${encodeURIComponent(text.trim())}`)}>
              <Search /> <Text as="span" truncate>Search messages for “{text.trim()}”</Text>
            </Button>
          ) : shown.length ? null : nothing}
        </Loaded>
      </Stack>
    </>
  );
}

function Entry({ chat, active }: { chat: Chat; active: boolean }) {
  const { drafts, toChat } = useCord();
  const [menu, setMenu] = useState(false);
  const group = chat.kind === "group";
  const m = chat.messages.findLast((x) => !x.thread || x.also);
  const mine = m?.by === ME;
  const draft = drafts[chat.id];
  const begun = !active && (draft?.text.trim() || draft?.files.length);
  const line = !m ? (group ? "New group" : "No messages yet") : m.kind === "notice" ? m.text! : (group && !mine ? `${firstName(m.by)}: ` : "") + oneLine(m);
  return (
    <ChatRow
      href={`#${root}/chat/${chat.id}`}
      title={chat.title}
      badge={<AgentBadge id={otherOf(chat)?.id} />}
      avatar={<ChatFace chat={chat} online />}
      time={m ? whenOf(m) : undefined}
      preview={chat.typing ? typingText(chat.typing.map(firstName)) : begun ? `Draft: ${draft!.text.trim() || "files"}` : line}
      state={!chat.typing && !begun && mine && m.state && !m.deleted ? <SentTicks state={m.state} /> : undefined}
      unread={chat.unread}
      marked={chat.marked}
      mentioned={chat.mentioned}
      pinned={chat.pinned}
      muted={!!chat.muted}
      archived={chat.archived}
      active={active}
      onOpen={() => toChat(chat.id)}
      onMenu={() => setMenu(true)}
      menu={
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <IconButton label={`Options for ${chat.title}`} size="sm" variant="scrim"><Ellipsis /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}><ChatMenu chat={chat} /></DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}

/** All threads the user follows, the unread ones first. */
export function ThreadList({ open }: { open?: string }) {
  const { chats, state, query, setQuery, toChat } = useCord();
  const only = query.get("filter") === "unread" ? "unread" : "all";
  const shown = (state === "empty" ? [] : chats)
    .flatMap((chat) => chat.messages.map((m) => ({ chat, m, replies: chat.messages.filter((r) => r.thread === m.id), news: chat.threadNews?.[m.id] ?? 0 })))
    .filter((t) => t.replies.length && !t.chat.unfollowed?.includes(t.m.id) && (only === "all" || t.news || t.m.id === open))
    .toSorted((a, b) => b.news - a.news);
  return (
    <>
      <Stack padding="sm">
        <ChoiceChips label="Which threads" value={only} onChange={(f) => setQuery({ filter: f === "all" ? null : f })} options={[{ value: "all", label: "All I follow" }, { value: "unread", label: "Unread" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Loaded what="The threads">
          {shown.length ? (
            <OpenRows label="Threads">
              {shown.map(({ chat, m, replies, news }) => {
                const last = replies.at(-1)!;
                return (
                  <OpenRow
                    key={m.id}
                    title={`${youOr(m.by)}: ${oneLine(m)}`}
                    description={`${chat.title} · ${replies.length === 1 ? "1 reply" : `${replies.length} replies`}, last from ${last.by === ME ? "you" : firstName(last.by)}`}
                    lines={2}
                    media={<ChatFace chat={chat} />}
                    time={whenOf(last)}
                    unread={!!news}
                    active={open === m.id}
                    actions={news ? <Badge size="sm" tone="info">{news} new</Badge> : undefined}
                    onOpen={() => toChat(chat.id, `/thread/${m.id}`)}
                  />
                );
              })}
            </OpenRows>
          ) : only === "unread" ? <EmptyState title="Everything is read" /> : <EmptyState icon={<MessagesSquare />} title="No threads yet" description="Those you begin, write in or are mentioned in are here." />}
        </Loaded>
      </Stack>
    </>
  );
}

export function CallList({ open }: { open?: string }) {
  const { chats, state, query, setQuery, toChat, call } = useCord();
  const only = query.get("filter") === "missed" ? "missed" : "all";
  const shown = (state === "empty" ? [] : calls).filter((c) => only === "all" || (!c.mine && c.call.state === "missed"));
  return (
    <>
      <Stack padding="sm">
        <ChoiceChips label="Which calls" value={only} onChange={(f) => setQuery({ filter: f === "all" ? null : f })} options={[{ value: "all", label: "All" }, { value: "missed", label: "Missed" }]} />
      </Stack>
      <Stack grow scroll="y">
        <Loaded what="The calls">
          {shown.length ? (
            <OpenRows label="Calls">
              {shown.map((c) => {
                const title = chats.find((x) => x.id === c.chat)?.title ?? "Somebody";
                return (
                  <OpenRow
                    key={c.id}
                    title={title}
                    description={callText(c.call, c.mine)}
                    active={open === c.chat}
                    media={!c.mine && c.call.state === "missed" ? <PhoneMissed /> : c.mine ? <PhoneOutgoing /> : <PhoneIncoming />}
                    time={c.time}
                    onOpen={() => toChat(c.chat)}
                    actions={<IconButton label={`Call ${title}`} size="lg" onClick={() => call(c.chat, c.call.video)}>{c.call.video ? <Video /> : <Phone />}</IconButton>}
                  />
                );
              })}
            </OpenRows>
          ) : <EmptyState icon={<Phone />} title={only === "missed" ? "No missed calls" : "No calls yet"} description="Call somebody from the chat with them." />}
        </Loaded>
      </Stack>
    </>
  );
}

