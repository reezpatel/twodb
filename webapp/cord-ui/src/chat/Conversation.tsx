import { useToasts } from "@twodb/app-kit";
import { Alert, Banner, Button, ChatDivider, DropZone, EmptyState, IconButton, MessageScroller, Spacer, Stack, Text, TypingLine } from "@twodb/blocks";
import { Forward, MessagesSquare, Pin, Star, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { AttachmentRow, ChatInfo, MessageInfo } from "../api/cord.ts";
import { entries } from "../lib/rows.ts";
import { keyOf, sentState, shownMessages, type MessageId, type Place } from "../lib/store.ts";
import { withNames } from "../lib/text.ts";
import { mayWrite, oneLine, useCord, usePeople, useRun, useShows, useStore } from "../parts/context.tsx";
import { useGo } from "../parts/nav.ts";
import { noticeText, typingText } from "../parts/words.ts";
import { ActionsContext, type Actions } from "./actions.tsx";
import { Composer, useAddFiles } from "./Composer.tsx";
import { DeleteDialog, DetailsDialog } from "./dialogs.tsx";
import { ForwardDialog } from "./ForwardDialog.tsx";
import { isMedia } from "./Media.tsx";
import { Message } from "./Message.tsx";
import { Viewer } from "./Viewer.tsx";

interface GoTo {
  key: string;
  where: "center" | "top";
  turn: number;
}
let turns = 0;
const none = new Map<string, number>();

/** The messages of a chat or of one of its threads, and the field to write. */
export function Conversation({ place, chat, onCall }: { place: Place; chat: ChatInfo; onCall: (video: boolean) => void }) {
  const { store, me } = useCord();
  const { toast } = useToasts();
  const run = useRun();
  const go = useGo();
  const show = useShows();
  const { all, nameOf } = usePeople();
  const key = keyOf(place);
  const part = useStore((s) => s.parts.get(key));
  const messages = useStore((s) => shownMessages(s, place));
  const waiting = useStore((s) => s.waiting);
  const typing = useStore((s) => s.typing.get(key) ?? none);
  const unread = useStore(() => (place.thread ? 0 : store.unreadOf(place.chat)));
  const online = useStore((s) => s.online);

  const [query, setQuery] = useSearchParams();
  const at = query.get("at");
  const [goTo, setGoTo] = useState<GoTo>();
  const [newAfter, setNewAfter] = useState<number>();
  const [marked, setMarked] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ remove?: MessageInfo[]; forward?: MessageInfo[]; info?: MessageInfo; view?: AttachmentRow }>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(0);
  const addFiles = useAddFiles(place);

  const move = useCallback((key: string, where: GoTo["where"]) => setGoTo({ key, where, turn: ++turns }), []);
  const jump = useCallback(
    async (id: MessageId) => {
      try {
        await store.open(place, id);
      } catch {
        return void toast("This message is not there any more.", { tone: "error" });
      }
      if (!store.get().parts.get(key)?.messages.some((m) => m.message.id === id)) {
        // A thread can quote something from the chat, and the other way round.
        if (place.thread) go.chat(place.chat, id);
        else toast("This message is in a thread.", { tone: "info" });
        return;
      }
      move(id, "center");
      setMarked(id);
      setTimeout(() => setMarked((now) => (now === id ? undefined : now)), 2200);
    },
    [store, key, go, toast, move], // eslint-disable-line react-hooks/exhaustive-deps -- `key` says what `place` is
  );
  // Opening it. What is asked for in the address is done once, so going there again works.
  const opened = useRef<string>(undefined);
  useEffect(() => {
    if (at) {
      opened.current = key;
      setQuery((q) => (q.delete("at"), q), { replace: true });
      void jump(at);
      return;
    }
    if (opened.current === key) return;
    opened.current = key;
    void store.open(place).then(
      ({ key: to, after }) => {
        const news = after !== undefined && shownMessages(store.get(), place).some((m) => (m.message.number ?? 0) > after && m.message.sender_id !== me.user && m.message.kind !== "notice");
        setNewAfter(news ? after : undefined);
        move(news ? "new" : "end", "top");
        return to;
      },
      () => {},
    );
  }, [key, at]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => entries(messages, show.zone, me.user, newAfter), [messages, show.zone, me.user, newAfter]);
  /** Up to which number everything was seen, if this entry was. */
  const numbers = useMemo(() => {
    let last = 0;
    return new Map(list.map((e) => [e.key, (last = Math.max(last, "info" in e ? (e.info.message.number ?? 0) : 0))]));
  }, [list]);
  const onSeen = useCallback(
    (entry: string, atEnd: boolean) => {
      seen.current = numbers.get(entry) ?? 0;
      store.seen(place, seen.current);
      if (atEnd) store.trim(key);
    },
    [store, key, numbers], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && store.seen(place, seen.current);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [store, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const toEnd = useCallback(() => void store.open(place, "end").then(() => move("end", "top"), () => {}), [store, key, move]); // eslint-disable-line react-hooks/exhaustive-deps
  const pins = chat.pins;
  const state = useRef({ pins, nameOf, people: chat.members.filter((m) => m.user_id !== me.user).map((m) => ({ id: m.user_id, name: nameOf(m.user_id) })) });
  state.current = { pins, nameOf, people: chat.members.filter((m) => m.user_id !== me.user).map((m) => ({ id: m.user_id, name: nameOf(m.user_id) })) };
  const actions = useMemo<Actions>(
    () => ({
      react: (m, emoji) => run(() => store.react(m, emoji)),
      quote: (m) => {
        store.setDraft(key, { quote: m, ...(store.draft(key).editing && { editing: null, text: store.draft(key).kept, kept: "" }) });
        field.current?.focus();
      },
      thread: (m) => go.thread(m.message.chat_id, m.message.thread_id ?? m.message.id),
      edit: (m) => {
        const d = store.draft(key);
        store.setDraft(key, { editing: m, kept: d.editing ? d.kept : d.text, text: withNames(m.message.text, state.current.people), quote: null });
        // The menu gives the keyboard back to its button first.
        setTimeout(() => field.current?.focus(), 60);
      },
      copy: (m) => run(() => navigator.clipboard.writeText(withNames(m.message.text, [...store.get().people.values()])), "Copied"),
      star: (m) => run(() => store.star(m, !store.shown(m).starred)),
      pin: (m) => run(() => store.pin(m.message.chat_id, m.message.id, !state.current.pins.some((p) => p.id === m.message.id))),
      forward: (m) => setDialog({ forward: [m] }),
      remove: (m) => setDialog({ remove: [m] }),
      info: (m) => setDialog({ info: m }),
      select: (m) => setSelected((old) => (old.has(m.message.id) ? new Set([...old].filter((id) => id !== m.message.id)) : new Set([...old, m.message.id]))),
      jump: (id) => void jump(id),
      view: (a) => setDialog({ view: a }),
      person: (id) => go.to(`/person/${id}`),
      call: onCall,
    }),
    [store, key, go, run, jump, onCall],
  );

  const writeNot = mayWrite(chat, me.user, all);
  const admin = !!chat.members.find((m) => m.user_id === me.user)?.admin;
  const group = chat.chat.kind === "group";
  const chosen = messages.filter((m) => selected.has(m.message.id));
  const pinned = useMemo(() => new Set(pins.map((p) => p.id)), [pins]);
  const [pin, setPin] = useState(0);
  const thisPin = pins[pin % Math.max(1, pins.length)];
  const top = part?.top;
  const names = [...typing.keys()].map(nameOf);
  const close = () => setDialog({});
  return (
    <ActionsContext value={actions}>
      <DropZone onFiles={(f) => !writeNot && void addFiles(f)}>
        {thisPin && !place.thread ? (
          <Banner
            icon={<Pin />}
            label={`Go to the pinned message${pins.length > 1 ? ` ${(pin % pins.length) + 1} of ${pins.length}` : ""}`}
            onOpen={() => {
              void jump(thisPin.id);
              setPin((n) => (n + 1) % pins.length);
            }}
            actions={
              writeNot ? null : (
                <IconButton label="Unpin for everybody" onClick={() => run(() => store.pin(place.chat, thisPin.id, false))}>
                  <X />
                </IconButton>
              )
            }
          >
            {nameOf(thisPin.sender)}: {thisPin.deleted ? "Deleted message" : oneLine({ ...thisPin, deleted_at: null }, nameOf) || "File"}
          </Banner>
        ) : null}
        {place.thread && top && part.before ? (
          <Banner icon={<MessagesSquare />} label="Go to the first message" onOpen={() => void jump(place.thread!)}>
            {nameOf(top.message.sender_id)}: {oneLine(top.message, nameOf, top.attachments) || "File"}
          </Banner>
        ) : null}
        {!part || (part.loading && !messages.length) ? (
          <Stack grow fill align="center" justify="center">
            <Text variant="muted">Loading…</Text>
          </Stack>
        ) : part.error ? (
          <Stack grow padding="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: toEnd }}>
              {part.error}
            </Alert>
          </Stack>
        ) : list.length ? (
          <MessageScroller label="Messages" before={part.before} after={part.after} onStart={() => void store.older(key)} onEnd={() => void store.newer(key)} goTo={goTo} onSeen={onSeen} onNewest={toEnd} news={unread}>
            {list.map((e) => (
              <Stack key={e.key} data-key={e.key}>
                {e.kind === "day" ? (
                  <Stack align="center" padding="sm">
                    <ChatDivider>{show.day(e.day)}</ChatDivider>
                  </Stack>
                ) : e.kind === "new" ? (
                  <ChatDivider tone="new">New messages</ChatDivider>
                ) : e.kind === "notice" ? (
                  <Stack align="center" padding="sm">
                    <ChatDivider>{noticeText(e.info, me.user, nameOf)}</ChatDivider>
                  </Stack>
                ) : (
                  <>
                    <Message
                      info={e.info}
                      first={e.first}
                      group={group || !!place.thread}
                      state={e.info.message.sender_id === me.user ? sentState(e.info.message, chat, all, waiting.find((w) => w.message.id === e.key)) : undefined}
                      error={waiting.find((w) => w.message.id === e.key)?.error}
                      inThread={!!place.thread}
                      pinned={pinned.has(e.key)}
                      writes={!writeNot}
                      admin={admin}
                      marked={marked === e.key}
                      selecting={selected.size > 0}
                      selected={selected.has(e.key)}
                    />
                    {e.key === place.thread ? (
                      <Stack align="center" padding="sm">
                        <ChatDivider>{repliesText(e.info.thread?.replies ?? 0)}</ChatDivider>
                      </Stack>
                    ) : null}
                  </>
                )}
              </Stack>
            ))}
          </MessageScroller>
        ) : (
          <EmptyState size="fill" title="Nothing here yet" description={writeNot ?? "Write the first message."} />
        )}
        <TypingLine>{names.length ? typingText(names) : undefined}</TypingLine>
        {selected.size ? (
          <Stack direction="row" align="center" gap="sm" padding="sm" divider="top" role="toolbar" aria-label="Selected messages">
            <IconButton label="Select nothing" size="lg" onClick={() => setSelected(new Set())}>
              <X />
            </IconButton>
            <Text as="span">{selected.size} selected</Text>
            <Spacer />
            <IconButton label="Star them" size="lg" onClick={() => (run(() => Promise.all(chosen.map((m) => store.star(m, true)))), setSelected(new Set()))}>
              <Star />
            </IconButton>
            <IconButton label="Forward them" size="lg" onClick={() => setDialog({ forward: chosen })}>
              <Forward />
            </IconButton>
            <IconButton label="Delete them for everybody" size="lg" variant="danger" disabled={!admin && chosen.some((m) => m.message.sender_id !== me.user)} onClick={() => setDialog({ remove: chosen })}>
              <Trash2 />
            </IconButton>
          </Stack>
        ) : writeNot ? (
          <Stack align="center" padding="md" divider="top">
            <Text variant="muted">{writeNot}</Text>
          </Stack>
        ) : (
          <Composer
            key={key}
            place={place}
            chat={chat}
            field={field}
            onSent={() => {
              setNewAfter(undefined);
              toEnd();
              if (!online) toast("No connection. It is sent as soon as there is one.", { tone: "info" });
            }}
          />
        )}
      </DropZone>
      {dialog.remove ? <DeleteDialog messages={dialog.remove} onDone={() => setSelected(new Set())} onClose={close} /> : null}
      {dialog.forward ? <ForwardDialog messages={dialog.forward} onDone={() => setSelected(new Set())} onClose={close} /> : null}
      {dialog.info ? <DetailsDialog info={messages.find((m) => m.message.id === dialog.info!.message.id) ?? dialog.info} chat={chat} onClose={close} /> : null}
      {dialog.view ? <Viewer start={dialog.view} all={messages.flatMap((m) => m.attachments.filter(isMedia).map((a) => ({ a, m: m.message })))} onClose={close} /> : null}
    </ActionsContext>
  );
}
const repliesText = (n: number) => (n === 0 ? "No replies yet" : n === 1 ? "1 reply" : `${n} replies`);

export const NoConversation = () => (
  <Stack grow fill>
    <EmptyState size="fill" icon={<MessagesSquare />} title="Choose a chat" description="Or begin a new one with the button above the list." />
  </Stack>
);
export const GoneChat = ({ onBack }: { onBack: () => void }) => (
  <Stack grow fill>
    <EmptyState size="fill" title="This chat is not there" description="It was deleted, or you are not in it any more." action={<Button onClick={onBack}>To the chats</Button>} />
  </Stack>
);
