import { Button, ChatRow, ChoiceChips, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, EmptyState, IconButton, Input, SentTicks, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { Archive, Ellipsis, MessageSquarePlus, MessagesSquare, Search, Star } from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import type { ChatInfo } from "../api/cord.ts";
import { sentState, type ChatId } from "../lib/store.ts";
import { describe, isMuted, oneLine, useCord, usePeople, useShows, useStore, useTick } from "../parts/context.tsx";
import { AgentBadge, ChatFace } from "../parts/Face.tsx";
import { Head } from "../parts/Head.tsx";
import { chatPath, useGo } from "../parts/nav.ts";
import { callText, noticeText, typingText } from "../parts/words.ts";
import { ChatMenu } from "./ChatMenu.tsx";
import { ClearDialog } from "./ClearDialog.tsx";
import { inList } from "./order.ts";
import { NewChat } from "./NewChat.tsx";

type Filter = "all" | "unread" | "groups" | "archive";

/** All chats, the latest first. */
export function ChatList({ open }: { open?: ChatId }) {
  const { store, me } = useCord();
  const { all } = usePeople();
  const go = useGo();
  const large = useLargeViewport();
  const chats = useStore((s) => s.chats);
  const changes = useStore((s) => s.changes);
  const read = useStore((s) => s.read);
  const [filter, setFilter] = useState<Filter>("all");
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState<ChatId>();
  // The end of a mute, and "today" in the times.
  useTick(60_000);

  const known = useMemo(() => [...chats.values()].map((c) => store.shownChat(c)), [chats, changes, store]); // eslint-disable-line react-hooks/exhaustive-deps
  const archived = known.filter((c) => c.mine?.archived).length;
  const word = text.trim().toLowerCase();
  const isNew = (c: ChatInfo) => store.unreadOf(c.chat.id) > 0 || !!c.mine?.unread_mark;
  const shown = useMemo(
    () =>
      known
        .filter((c) => (word ? describe(c, me.user, all).title.toLowerCase().split(/\s+/).some((_, i, w) => w.slice(i).join(" ").startsWith(word)) : !!c.mine?.archived === (filter === "archive")))
        .filter((c) => word || (filter === "unread" ? isNew(c) || c.chat.id === open : filter !== "groups" || c.chat.kind === "group"))
        .sort(inList),
    [known, word, filter, me.user, all, read, open], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const clear = useCallback((id: ChatId) => setClearing(id), []);
  return (
    <>
      <Head title="Chats" level={1}>
        {large ? null : (
          <IconButton label="Starred messages" size="lg" onClick={() => go.to("/starred")}>
            <Star />
          </IconButton>
        )}
        <IconButton label="Search messages" size="lg" onClick={() => go.to("/search")}>
          <Search />
        </IconButton>
        <IconButton label="New chat" size="lg" onClick={() => setAdding(true)}>
          <MessageSquarePlus />
        </IconButton>
      </Head>
      <Stack gap="sm" padding="sm">
        <Input type="search" aria-label="Find a chat" placeholder="Find a chat" startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && shown[0] && (go.chat(shown[0].chat.id), setText(""))} />
        {word ? null : (
          <ChoiceChips<Filter>
            label="Which chats"
            value={filter}
            onChange={setFilter}
            options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread" }, { value: "groups", label: "Groups" }, ...(archived || filter === "archive" ? [{ value: "archive" as const, label: `Archive ${archived || ""}`.trim() }] : [])]}
          />
        )}
      </Stack>
      <Stack as="nav" grow scroll="y" padding="sm" aria-label="Chats" gap="none">
        {shown.map((c) => (
          <Entry key={c.chat.id} chat={c} unread={store.unreadOf(c.chat.id)} active={c.chat.id === open} onClear={clear} />
        ))}
        {word ? (
          <Button variant="ghost" align="start" width="full" onClick={() => go.to(`/search?text=${encodeURIComponent(text.trim())}`)}>
            <Search /> <Text as="span" truncate>Search messages for “{text.trim()}”</Text>
          </Button>
        ) : shown.length ? null : (
          <Nothing filter={filter} onNew={() => setAdding(true)} />
        )}
      </Stack>
      {adding ? <NewChat onClose={() => setAdding(false)} /> : null}
      {clearing ? <ClearDialog chat={clearing} onClose={() => setClearing(undefined)} /> : null}
    </>
  );
}
function Nothing({ filter, onNew }: { filter: Filter; onNew: () => void }) {
  if (filter === "unread") return <EmptyState title="Everything is read" />;
  if (filter === "groups") return <EmptyState title="No groups yet" action={<Button onClick={onNew}>New group</Button>} />;
  if (filter === "archive") return <EmptyState icon={<Archive />} title="The archive is empty" />;
  return <EmptyState icon={<MessagesSquare />} title="No chats yet" description="Write to anybody in this workspace." action={<Button onClick={onNew}><MessageSquarePlus /> New chat</Button>} />;
}

/** A row has a border of its own around the lists of the store, so only those that changed are drawn again. */
const Entry = memo(function Entry({ chat, unread, active, onClear }: { chat: ChatInfo; unread: number; active: boolean; onClear: (id: ChatId) => void }) {
  const { host, me } = useCord();
  const { all, nameOf } = usePeople();
  const show = useShows();
  const go = useGo();
  const id = chat.chat.id;
  const [menu, setMenu] = useState(false);
  const typing = useStore((s) => s.typing.get(id));
  const draft = useStore((s) => s.drafts.get(id));
  const waiting = useStore((s) => s.waiting.findLast((w) => w.message.chat_id === id && (!w.message.thread_id || w.message.also_in_chat)));
  const { title, other } = describe(chat, me.user, all);
  const last = chat.last;
  const m = waiting?.message ?? last?.message;
  const mine = m?.sender_id === me.user;
  const group = chat.chat.kind === "group";
  const line = !m
    ? group ? "New group" : "No messages yet"
    : m.kind === "notice" ? noticeText(last!, me.user, nameOf)
    : m.kind === "call" && last?.call ? callText(last.call, me.user)
    : (group && !mine ? `${nameOf(m.sender_id).split(" ")[0]}: ` : "") + oneLine(m, nameOf, waiting?.attachments ?? last!.attachments);
  const names = typing && [...typing.keys()].map((u) => nameOf(u).split(" ")[0]!);
  const begun = !active && (draft?.text.trim() || draft?.files.length);
  return (
    <ChatRow
      href={host.addressOf(chatPath(id))}
      title={title}
      badge={<AgentBadge person={other} />}
      avatar={<ChatFace chat={chat} size="md" online />}
      time={m ? show.short(m.sent_at) : undefined}
      preview={names ? (group ? typingText(names) : "typing…") : begun ? `Draft: ${draft!.text.trim() || "files"}` : line}
      state={!names && !begun && m && mine && ["text", "voice"].includes(m.kind) && !m.deleted_at ? <SentTicks state={sentState(m, chat, all, waiting)} /> : undefined}
      unread={unread}
      marked={!!chat.mine?.unread_mark}
      mentioned={chat.mentioned && unread > 0}
      pinned={!!chat.mine?.pinned}
      muted={isMuted(chat)}
      archived={!!chat.mine?.archived}
      active={active}
      onOpen={() => go.chat(id)}
      onMenu={() => setMenu(true)}
      menu={
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <IconButton label={`Options for ${title}`} size="sm" variant="scrim">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}>
            <ChatMenu chat={chat} unread={unread} onClear={() => onClear(id)} />
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
});
