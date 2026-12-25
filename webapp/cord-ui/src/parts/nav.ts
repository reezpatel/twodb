import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router";
import type { MessageRow } from "../api/cord.ts";
import type { ChatId, MessageId } from "../lib/store.ts";

export const chatPath = (chat: ChatId, at?: MessageId) => `/chat/${chat}${at ? `?at=${at}` : ""}`;
export const threadPath = (chat: ChatId, thread: MessageId, at?: MessageId) => `/chat/${chat}/thread/${thread}${at ? `?at=${at}` : ""}`;
/** Where a message is to be seen: in the chat, or in its thread. */
export const pathOf = (m: Pick<MessageRow, "id" | "chat_id" | "thread_id" | "also_in_chat">) => (m.thread_id && !m.also_in_chat ? threadPath(m.chat_id, m.thread_id, m.id) : chatPath(m.chat_id, m.id));

export function useGo() {
  const navigate = useNavigate();
  const to = useCallback((path: string, replace = false) => void navigate(path, { replace }), [navigate]);
  return useMemo(
    () => ({
      to,
      chat: (chat: ChatId, at?: MessageId) => to(chatPath(chat, at)),
      thread: (chat: ChatId, thread: MessageId, at?: MessageId) => to(threadPath(chat, thread, at)),
      message: (m: Parameters<typeof pathOf>[0]) => to(pathOf(m)),
    }),
    [to],
  );
}
