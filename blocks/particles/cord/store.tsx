import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { at, chats as begin, ME, people, personOf } from "./mock";
import type { Chat, Draft, Message, ScreenProps } from "./types";

const NO_DRAFT: Draft = { text: "", files: [] };

/** Names while writing, ids once it is sent. */
export const withIds = (text: string) => people.reduce((t, p) => t.replaceAll(`@${p.name}`, at(p.id)), text).replaceAll("@all", at("all"));
export const withNames = (text: string) => text.replace(/<@([0-9A-Za-z]{26}|all)>/g, (_, id: string) => `@${id === "all" ? "all" : (personOf(id)?.name ?? "somebody")}`);

/** All chats, and what can be done with them. It lasts until the page is loaded again. */
export function useChats() {
  const [chats, setChats] = useState<Chat[]>(begin);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({ jonas: { text: "The fonts look good, but", files: [] } });
  const last = useRef(0);
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => window.clearTimeout(t));
  }, []);
  const actions = useMemo(() => {
    const save = (id: string, part: Partial<Chat> | ((c: Chat) => Partial<Chat>)) => setChats((all) => all.map((c) => (c.id === id ? { ...c, ...(typeof part === "function" ? part(c) : part) } : c)));
    const change = (chat: string, message: string, part: (m: Message) => Partial<Message>) => save(chat, (c) => ({ messages: c.messages.map((m) => (m.id === message ? { ...m, ...part(m) } : m)) }));
    const newId = () => `new-${++last.current}`;
    const later = (ms: number, run: () => void) => void timers.current.add(window.setTimeout(run, ms));
    return {
      save,
      change,
      /** The chat goes to the top of the list. */
      send: (chat: string, message: Partial<Message>, offline = false) => {
        const id = newId();
        const time = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        setChats((all) => {
          const c = all.find((x) => x.id === chat);
          if (!c) return all;
          return [{ ...c, unread: 0, marked: false, messages: [...c.messages, { id, by: ME, day: "Today", time, state: "waiting" as const, ...message }] }, ...all.filter((x) => x.id !== chat)];
        });
        if (offline) return;
        later(500, () => change(chat, id, () => ({ state: "sent" })));
        later(1300, () => change(chat, id, () => ({ state: "arrived" })));
      },
      react: (chat: string, message: string, emoji: string) =>
        change(chat, message, (m) => {
          const all = m.reactions ?? [];
          const old = all.find((r) => r.emoji === emoji);
          if (!old) return { reactions: [...all, { emoji, by: [ME] }] };
          const by = old.by.includes(ME) ? old.by.filter((p) => p !== ME) : [...old.by, ME];
          return { reactions: all.map((r) => (r === old ? { ...r, by } : r)).filter((r) => r.by.length) };
        }),
      add: (chat: Omit<Chat, "id">) => {
        const id = newId();
        setChats((all) => [{ ...chat, id }, ...all]);
        return id;
      },
      drop: (id: string) => setChats((all) => all.filter((c) => c.id !== id)),
      draft: (key: string, part: Partial<Draft> | null) => setDrafts((all) => ({ ...all, [key]: part ? { ...(all[key] ?? NO_DRAFT), ...part } : NO_DRAFT })),
    };
  }, []);
  return { chats, drafts, ...actions };
}

export type Cord = ScreenProps &
  ReturnType<typeof useChats> & {
    /** Opens a chat or something of it. The list at the left stays as it is. */
    toChat: (id: string, rest?: string) => void;
    call: (chat: string, video: boolean) => void;
    offline: boolean;
  };
export const CordContext = createContext<Cord | null>(null);
export const useCord = () => useContext(CordContext)!;
export const useDraft = (key: string) => useCord().drafts[key] ?? NO_DRAFT;

