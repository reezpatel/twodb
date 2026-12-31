import { Bell, BellOff, Ellipsis, Forward, MessageSquareOff, MessagesSquare, Phone, Pin, Star, Trash2, Video, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Banner, Button, ChatThread, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropZone, EmptyState, IconButton, PaneHead, Spacer, Stack, Text, type ChatMessage } from "../../src";
import { ChatMenu } from "./ChatMenu";
import { asAttachments, Composer } from "./Composer";
import { canSelect, isThere, MessageTools, shown } from "./Message";
import { ME, personOf, pictures, root } from "./mock";
import { AgentBadge, ChatFace, firstName, mayNotWrite, nameOf, oneLine, otherOf, typingText } from "./show";
import { useCord, useDraft, withNames } from "./store";
import type { Chat, Message as MessageData } from "./types";
import type { Area } from "./Shell";

export function ChatPane({ chat }: { chat: Chat }) {
  const { go, toChat, save, toast, call } = useCord();
  const other = otherOf(chat);
  const here = chat.members.filter((m) => m !== ME && personOf(m)?.online).length;
  const about = chat.typing ? typingText(chat.typing.map(firstName)) : other ? other.seen : chat.members.length === 1 ? "Only you" : `${chat.members.length} members${here ? `, ${here} online` : ""}`;
  const unmute = () => {
    save(chat.id, { muted: undefined });
    toast("Notifications are on again");
  };
  const header = (
    <PaneHead level={1} title={chat.title} media={<ChatFace chat={chat} online />} about={about} onBack={() => go(root)} onTitle={{ label: "About this chat", run: () => toChat(chat.id, "/info") }}>
      {other && !other.left && !other.agent ? (
        <>
          <IconButton label="Call" size="lg" onClick={() => call(chat.id, false)}><Phone /></IconButton>
          <IconButton label="Video call" size="lg" onClick={() => call(chat.id, true)}><Video /></IconButton>
        </>
      ) : null}
      {chat.muted ? <IconButton label="Muted. Unmute" size="lg" onClick={unmute}><BellOff /></IconButton> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label="Options of this chat" size="lg"><Ellipsis /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}><ChatMenu chat={chat} /></DropdownMenuContent>
      </DropdownMenu>
    </PaneHead>
  );
  return <Conversation key={chat.id} chat={chat} header={header} />;
}

export function ThreadPane({ chat, thread }: { chat: Chat; thread: string }) {
  const { toChat, save, toast } = useCord();
  const follows = !chat.unfollowed?.includes(thread);
  const close = () => toChat(chat.id);
  const follow = () => {
    save(chat.id, { unfollowed: follows ? [...(chat.unfollowed ?? []), thread] : chat.unfollowed?.filter((t) => t !== thread) });
    toast(follows ? "You are not told about new replies any more" : "You are told about new replies");
  };
  const header = (
    <PaneHead title="Thread" about={chat.title} onBack={close} onClose={close}>
      <IconButton label={follows ? "Do not follow this thread" : "Follow this thread"} size="lg" onClick={follow}>{follows ? <Bell /> : <BellOff />}</IconButton>
    </PaneHead>
  );
  return <Conversation key={thread} chat={chat} thread={thread} header={header} />;
}

/** Messages that are only there in one state of the particle. */
function extra(state: string | null): MessageData[] {
  const mine = { by: ME, day: "Today", time: "09:31" };
  if (state === "failed") return [{ ...mine, id: "failed", text: "Here is the new text of the mail.", state: "failed" }];
  if (state === "uploading")
    return [
      { ...mine, id: "uploading", text: "The large ones:", state: "waiting", files: [{ ...pictures.dawn, id: "up-1", progress: 0.64 }, { ...pictures.dusk, id: "up-2", progress: 0.12 }] },
      { ...mine, id: "upload-error", state: "waiting", files: [{ id: "up-3", name: "Harbour film.mp4", kind: "video/mp4", size: 84_000_000, error: "The connection was lost" }] },
    ];
  return [];
}

/** The messages of a chat or of one of its threads, and the field to write. */
function Conversation({ chat, thread, header }: { chat: Chat; thread?: string; header: ReactNode }) {
  const cord = useCord();
  const { go, react, state, query, setQuery, save, change, draft: saveDraft, toast, toChat } = cord;
  const key = thread ? `${chat.id}/${thread}` : chat.id;
  const draft = useDraft(key);
  const field = useRef<HTMLTextAreaElement>(null);
  const place = thread ? null : state;
  const at = query.get("at");
  const chosenAtFirst = thread ? null : query.get("select");
  // Where the news began when it was opened.
  const [opened] = useState(() => (!thread && chat.unread ? chat.newFrom : undefined));
  const newFrom = place === "unread" ? chat.newFrom : opened;
  const [goTo, setGoTo] = useState<{ key: string; where: "center" | "top"; turn: number }>({ key: newFrom ? "new" : "end", where: "top", turn: 1 });
  const [marked, setMarked] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [pin, setPin] = useState(0);
  const [menu, setMenu] = useState<string>();
  const move = (to: string, where: "center" | "top") => setGoTo((old) => ({ key: to, where, turn: old.turn + 1 }));

  // It is seen now.
  useEffect(() => save(chat.id, (c) => (thread ? { threadNews: { ...c.threadNews, [thread]: 0 } } : { unread: 0, marked: false, mentioned: false })), [chat.id, thread, save]);
  useEffect(() => {
    if (place === "unread") move("new", "top");
    else if (place === "failed" || place === "uploading") move("end", "top");
  }, [place]);
  useEffect(() => setSelected(chosenAtFirst?.split(",") ?? []), [chosenAtFirst]);
  useEffect(() => {
    if (!marked) return;
    const t = window.setTimeout(() => setMarked(undefined), 2200);
    return () => window.clearTimeout(t);
  }, [marked]);
  const jump = (id: string) => {
    const m = chat.messages.find((x) => x.id === id);
    if (!m) return toast("This message is not there any more.", "error");
    // A thread can quote something from the chat.
    if (thread && id !== thread && m.thread !== thread) return toChat(chat.id, `?at=${id}`);
    move(id, "center");
    setMarked(id);
  };
  useEffect(() => {
    if (at) jump(at);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each address

  const messages = [...chat.messages.filter((m) => (thread ? m.id === thread || m.thread === thread : !m.thread || m.also)), ...extra(place)];
  const pins = thread ? [] : chat.messages.filter((m) => m.pinned && !m.deleted);
  const thisPin = pins[pin % Math.max(1, pins.length)];
  const writeNot = mayNotWrite(chat);
  const chosen = chat.messages.filter((m) => selected.includes(m.id));
  const quote = (m: MessageData) => {
    saveDraft(key, { quote: m.id, ...(draft.editing && { editing: undefined, text: draft.kept ?? "", kept: undefined }) });
    field.current?.focus();
  };
  const edit = (m: MessageData) => {
    saveDraft(key, { editing: m.id, kept: draft.editing ? draft.kept : draft.text, text: withNames(m.text ?? ""), quote: undefined });
    field.current?.focus();
  };
  const byId = (id: string) => messages.find((m) => m.id === id);
  const select = (id: string) => {
    const m = byId(id);
    if (m && canSelect(m)) setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
  };
  const rows = messages.flatMap((m): ChatMessage[] => {
    const line = (id: string, body: string, notice: true | "new"): ChatMessage => ({ id, authorId: "", time: "", date: m.day, notice, body });
    const replies = messages.length - 1;
    return [
      ...(m.id === newFrom ? [line("new", "New messages", "new")] : []),
      shown(cord, chat, m, !!thread),
      ...(m.id === thread ? [line("replies", !replies ? "No replies yet" : replies === 1 ? "1 reply" : `${replies} replies`, true)] : []),
    ];
  });
  const star = () => {
    chosen.forEach((m) => change(chat.id, m.id, () => ({ starred: true })));
    setSelected([]);
    toast(chosen.length === 1 ? "The message has a star" : "The messages have a star");
  };
  const ask = (dialog: string) => setQuery({ dialog, message: selected.join(",") });
  const banner = thisPin ? (
    <Banner
      icon={<Pin />}
      label="Go to the pinned message"
      onOpen={() => (jump(thisPin.id), setPin((n) => (n + 1) % pins.length))}
      actions={writeNot ? null : <IconButton label="Unpin for everybody" onClick={() => change(chat.id, thisPin.id, () => ({ pinned: false }))}><X /></IconButton>}
    >
      {nameOf(thisPin.by)}: {oneLine(thisPin)}
    </Banner>
  ) : null;
  const content =
    place === "loading-messages" ? (
      <Stack grow align="center" justify="center"><Text variant="muted">Loading…</Text></Stack>
    ) : place === "messages-error" ? (
      <Stack grow padding="md">
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => setQuery({ state: null }) }}>The messages could not be loaded.</Alert>
      </Stack>
    ) : !messages.length && writeNot ? (
      <EmptyState size="fill" title="Nothing here yet" description={writeNot} />
    ) : undefined;
  const composer = selected.length ? (
    <Stack direction="row" align="center" gap="sm" padding="sm" divider="top" role="toolbar" aria-label="Selected messages">
      <IconButton label="Select nothing" size="lg" onClick={() => setSelected([])}><X /></IconButton>
      <Text as="span">{selected.length} selected</Text>
      <Spacer />
      <IconButton label="Star them" size="lg" onClick={star}><Star /></IconButton>
      <IconButton label="Forward them" size="lg" onClick={() => ask("forward")}><Forward /></IconButton>
      <IconButton label="Delete them for everybody" size="lg" variant="danger" disabled={!chat.admins.includes(ME) && chosen.some((m) => m.by !== ME)} onClick={() => ask("delete-message")}><Trash2 /></IconButton>
    </Stack>
  ) : writeNot ? (
    <Stack align="center" padding="md" divider="top"><Text variant="muted">{writeNot}</Text></Stack>
  ) : (
    <Composer chat={chat} thread={thread} field={field} onSent={() => move("end", "top")} />
  );
  return (
    <DropZone onFiles={(f) => !writeNot && saveDraft(key, { files: [...draft.files, ...asAttachments(f)] })}>
      <ChatThread
        variant="flush"
        viewerId={ME}
        conversation={{
          id: key,
          title: thread ? `the thread in ${chat.title}` : chat.title,
          members: [...new Set([...chat.members, ...messages.map((m) => m.by)])].map((id) => ({ id, name: nameOf(id), badge: personOf(id)?.agent ? <AgentBadge id={id} /> : undefined })),
          messages: rows,
          typing: !thread && chat.typing ? typingText(chat.typing.map(firstName)) : undefined,
        }}
        header={header}
        banner={banner}
        content={content}
        composer={composer}
        authors={chat.kind === "group" || !!thread}
        onMember={(id) => go(`${root}/person/${id}`)}
        goTo={goTo}
        onJump={jump}
        marked={marked}
        selected={selected}
        onSelect={select}
        onSend={() => {}}
        onReaction={(id, emoji) => react(chat.id, id, emoji)}
        messageTools={(row) => {
          const m = byId(row.id);
          if (!m || !isThere(m)) return null;
          return <MessageTools cord={cord} chat={chat} m={m} inThread={!!thread} menu={menu === m.id} onMenu={(open) => setMenu(open ? m.id : undefined)} onSelect={() => select(m.id)} onQuote={() => quote(m)} onEdit={() => edit(m)} />;
        }}
        onMessageMenu={(id) => {
          const m = byId(id);
          if (m && isThere(m)) setMenu(id);
        }}
        onMessageSwipe={(id) => {
          const m = byId(id);
          if (m && isThere(m) && !writeNot) quote(m);
        }}
      />
    </DropZone>
  );
}

export function NothingOpen({ area }: { area: Area }) {
  const { setQuery } = useCord();
  if (area === "threads") return <EmptyState size="fill" icon={<MessagesSquare />} title="Choose a thread" description="It opens beside its chat." />;
  if (area === "calls") return <EmptyState size="fill" icon={<Phone />} title="Choose a call" description="The chat with this person opens here." />;
  return <EmptyState size="fill" icon={<MessagesSquare />} title="Choose a chat" description="Or write to somebody new." action={<Button variant="secondary" onClick={() => setQuery({ dialog: "new-chat" })}>New chat</Button>} />;
}
export function GoneChat() {
  const { go } = useCord();
  return (
    <>
      <PaneHead title="Chat" level={1} onBack={() => go(root)} />
      <EmptyState size="fill" icon={<MessageSquareOff />} title="This chat is not there" description="It was deleted, or you are not in it any more." action={<Button variant="secondary" onClick={() => go(root)}>All chats</Button>} />
    </>
  );
}

