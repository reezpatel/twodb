import { useToasts } from "@twodb/app-kit";
import { Alert, Banner, Button, ChatThread, DropZone, EmptyState, IconButton, Spacer, Stack, Text, type ChatMessage } from "@twodb/blocks";
import { Forward, MessagesSquare, Pin, Star, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { AttachmentRow, ChatInfo, MessageInfo } from "../api/cord.ts";
import { entries } from "../lib/rows.ts";
import { sentState, shownMessages, type MessageId } from "../lib/store.ts";
import { withNames } from "../lib/text.ts";
import { describe, mayWrite, oneLine, useCord, usePeople, useRun, useShows, useStore } from "../parts/context.tsx";
import { AgentBadge, Face } from "../parts/Face.tsx";
import { useGo } from "../parts/nav.ts";
import { noticeText, typingText } from "../parts/words.ts";
import { ActionsContext, type Actions } from "./actions.tsx";
import { Composer, useAddFiles } from "./Composer.tsx";
import { DeleteDialog, DetailsDialog } from "./dialogs.tsx";
import { ForwardDialog } from "./ForwardDialog.tsx";
import { isMedia } from "./Media.tsx";
import { canSelect, isThere, MessageTools, shownMessage } from "./Message.tsx";
import { Viewer } from "./Viewer.tsx";

interface GoTo {
  key: string;
  where: "center" | "top";
  turn: number;
}
let turns = 0;
const none = new Map<string, number>();

/** The messages of a chat, and the field to write. */
export function Conversation({ chat, header, onCall }: { chat: ChatInfo; header: ReactNode; onCall: (video: boolean) => void }) {
  const { store, me } = useCord();
  const { toast } = useToasts();
  const run = useRun();
  const go = useGo();
  const show = useShows();
  const { all, nameOf } = usePeople();
  const key = chat.chat.id;
  const part = useStore((s) => s.parts.get(key));
  const messages = useStore((s) => shownMessages(s, key));
  const waiting = useStore((s) => s.waiting);
  const typing = useStore((s) => s.typing.get(key) ?? none);
  const unread = useStore(() => store.unreadOf(key));
  const online = useStore((s) => s.online);

  const [query, setQuery] = useSearchParams();
  const at = query.get("at");
  const [goTo, setGoTo] = useState<GoTo>();
  const [newAfter, setNewAfter] = useState<number>();
  const [marked, setMarked] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<string>();
  const [dialog, setDialog] = useState<{ remove?: MessageInfo[]; forward?: MessageInfo[]; info?: MessageInfo; view?: AttachmentRow }>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(0);
  const addFiles = useAddFiles(key);

  const move = useCallback((toKey: string, where: GoTo["where"]) => setGoTo({ key: toKey, where, turn: ++turns }), []);
  const jump = useCallback(
    async (id: MessageId) => {
      try {
        await store.open(key, id);
      } catch {
        return void toast("This message is not there any more.", { tone: "error" });
      }
      if (!store.get().parts.get(key)?.messages.some((m) => m.message.id === id)) {
        return void toast("This message is not there any more.", { tone: "error" });
      }
      move(id, "center");
      setMarked(id);
      setTimeout(() => setMarked((now) => (now === id ? undefined : now)), 2200);
    },
    [store, key, toast, move],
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
    void store.open(key).then(
      ({ key: to, after }) => {
        const news = after !== undefined && shownMessages(store.get(), key).some((m) => (m.message.number ?? 0) > after && m.message.sender_id !== me.user && m.message.kind !== "notice");
        setNewAfter(news ? after : undefined);
        move(news ? "new" : "end", "top");
        return to;
      },
      () => {},
    );
  }, [key, at]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => entries(messages, show.zone, me.user, newAfter), [messages, show.zone, me.user, newAfter]);
  const byId = useMemo(() => new Map(messages.map((m) => [m.message.id, m])), [messages]);
  /** Up to which number everything was seen, if this entry was. */
  const numbers = useMemo(() => {
    let last = 0;
    const out = new Map<string, number>();
    for (const e of list) {
      if ("info" in e) last = Math.max(last, e.info.message.number ?? 0);
      out.set(e.key, last);
    }
    return out;
  }, [list]);
  const onSeen = useCallback(
    (entry: string, atEnd: boolean) => {
      seen.current = numbers.get(entry) ?? 0;
      store.seen(key, seen.current);
      if (atEnd) store.trim(key);
    },
    [store, key, numbers],
  );
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && store.seen(key, seen.current);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [store, key]);

  const toEnd = useCallback(() => void store.open(key, "end").then(() => move("end", "top"), () => {}), [store, key, move]);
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
      select: (m) => {
        if (!canSelect(m)) return;
        setSelected((old) => (old.includes(m.message.id) ? old.filter((id) => id !== m.message.id) : [...old, m.message.id]));
      },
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
  const chosen = messages.filter((m) => selected.includes(m.message.id));
  const pinned = useMemo(() => new Set(pins.map((p) => p.id)), [pins]);
  const [pin, setPin] = useState(0);
  const thisPin = pins[pin % Math.max(1, pins.length)];
  const names = [...typing.keys()].map(nameOf);
  const close = () => setDialog({});
  const title = describe(chat, me.user, all).title;

  const members = useMemo(() => {
    const ids = new Set<string>([me.user, ...chat.members.map((m) => m.user_id), ...messages.map((m) => m.message.sender_id)]);
    return [...ids].map((id) => ({
      id,
      name: id === me.user ? "You" : nameOf(id),
      avatar: <Face id={id} size="sm" />,
      badge: <AgentBadge person={all.get(id)} />,
    }));
  }, [me.user, chat.members, messages, nameOf, all]);

  const waitingById = useMemo(() => new Map(waiting.map((w) => [w.message.id, w])), [waiting]);
  const rows = useMemo(() => {
    const out: ChatMessage[] = [];
    let currentDay = "";
    for (const e of list) {
      if (e.kind === "day") {
        currentDay = show.day(e.day);
        continue;
      }
      if (e.kind === "new") {
        out.push({ id: "new", authorId: "", time: "", date: currentDay, notice: "new", body: "New messages" });
        continue;
      }
      if (e.kind === "notice") {
        out.push({ id: e.key, authorId: "", time: "", date: currentDay, notice: true, body: noticeText(e.info, me.user, nameOf) });
        continue;
      }
      const pending = waitingById.get(e.key);
      out.push(
        shownMessage({
          info: e.info,
          date: currentDay,
          first: e.first,
          me: me.user,
          nameOf,
          show,
          actions,
          store,
          state: e.info.message.sender_id === me.user ? sentState(e.info.message, chat, all, pending) : undefined,
          error: pending?.error,
          pinned: pinned.has(e.key),
        }),
      );
    }
    return out;
  }, [list, show, me.user, nameOf, waitingById, actions, store, chat, all, pinned]);

  const banner = thisPin ? (
    <Banner
      icon={<Pin />}
      label={`Go to the pinned message${pins.length > 1 ? ` ${(pin % pins.length) + 1} of ${pins.length}` : ""}`}
      onOpen={() => {
        void jump(thisPin.id);
        setPin((n) => (n + 1) % pins.length);
      }}
      actions={
        writeNot ? null : (
          <IconButton label="Unpin for everybody" onClick={() => run(() => store.pin(key, thisPin.id, false))}>
            <X />
          </IconButton>
        )
      }
    >
      {nameOf(thisPin.sender)}: {thisPin.deleted ? "Deleted message" : oneLine({ ...thisPin, deleted_at: null }, nameOf) || "File"}
    </Banner>
  ) : undefined;

  const content =
    !part || (part.loading && !messages.length) ? (
      <Stack grow fill align="center" justify="center">
        <Text variant="muted">Loading…</Text>
      </Stack>
    ) : part.error ? (
      <Stack grow padding="md">
        <Alert tone="danger" icon action={{ label: "Try again", onClick: toEnd }}>
          {part.error}
        </Alert>
      </Stack>
    ) : !rows.length ? (
      <EmptyState size="fill" title="Nothing here yet" description={writeNot ?? "Write the first message."} />
    ) : undefined;

  const composer = selected.length ? (
    <Stack direction="row" align="center" gap="sm" padding="sm" divider="top" role="toolbar" aria-label="Selected messages">
      <IconButton label="Select nothing" size="lg" onClick={() => setSelected([])}>
        <X />
      </IconButton>
      <Text as="span">{selected.length} selected</Text>
      <Spacer />
      <IconButton label="Star them" size="lg" onClick={() => (run(() => Promise.all(chosen.map((m) => store.star(m, true)))), setSelected([]))}>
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
      chat={chat}
      field={field}
      onSent={() => {
        setNewAfter(undefined);
        toEnd();
        if (!online) toast("No connection. It is sent as soon as there is one.", { tone: "info" });
      }}
    />
  );

  return (
    <ActionsContext value={actions}>
      <DropZone onFiles={(f) => !writeNot && void addFiles(f)}>
        <ChatThread
          variant="flush"
          viewerId={me.user}
          conversation={{
            id: key,
            title,
            members,
            messages: rows,
            typing: names.length ? typingText(names) : undefined,
          }}
          header={header}
          banner={banner}
          content={content}
          composer={composer}
          authors={group}
          onMember={(id) => go.to(`/person/${id}`)}
          before={part?.before ?? false}
          after={part?.after ?? false}
          onStart={() => void store.older(key)}
          onEnd={() => void store.newer(key)}
          onSeen={onSeen}
          onNewest={toEnd}
          news={unread}
          goTo={goTo}
          onJump={(id) => void jump(id)}
          marked={marked}
          selected={selected}
          onSelect={(id) => {
            const m = byId.get(id);
            if (m) actions.select(m);
          }}
          onSend={() => {}}
          onReaction={(id, emoji) => {
            const m = byId.get(id);
            if (m) actions.react(m, emoji);
          }}
          messageTools={(row) => {
            const m = byId.get(row.id);
            if (!m || !isThere(m)) return null;
            return (
              <MessageTools
                info={m}
                pinned={pinned.has(m.message.id)}
                writes={!writeNot}
                admin={admin}
                menu={menu === m.message.id}
                onMenu={(open) => setMenu(open ? m.message.id : undefined)}
              />
            );
          }}
          onMessageMenu={(id) => {
            const m = byId.get(id);
            if (m && isThere(m)) setMenu(id);
          }}
          onMessageSwipe={(id) => {
            const m = byId.get(id);
            if (m && isThere(m) && !writeNot) actions.quote(m);
          }}
        />
      </DropZone>
      {dialog.remove ? <DeleteDialog messages={dialog.remove} onDone={() => setSelected([])} onClose={close} /> : null}
      {dialog.forward ? <ForwardDialog messages={dialog.forward} onDone={() => setSelected([])} onClose={close} /> : null}
      {dialog.info ? <DetailsDialog info={messages.find((m) => m.message.id === dialog.info!.message.id) ?? dialog.info} chat={chat} onClose={close} /> : null}
      {dialog.view ? <Viewer start={dialog.view} all={messages.flatMap((m) => m.attachments.filter(isMedia).map((a) => ({ a, m: m.message })))} onClose={close} /> : null}
    </ActionsContext>
  );
}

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
