import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router";
import type { MessageRow } from "../api/cord.ts";
import type { ChatId, MessageId } from "../lib/store.ts";

export const chatPath = (chat: ChatId, at?: MessageId) => `/chat/${chat}${at ? `?at=${at}` : ""}`;
/** Where a message is to be seen. */
export const pathOf = (m: Pick<MessageRow, "id" | "chat_id">) => chatPath(m.chat_id, m.id);

export function useGo() {
  const navigate = useNavigate();
  const to = useCallback((path: string, replace = false) => void navigate(path, { replace }), [navigate]);
  return useMemo(
    () => ({
      to,
      chat: (chat: ChatId, at?: MessageId) => to(chatPath(chat, at)),
      message: (m: Parameters<typeof pathOf>[0]) => to(pathOf(m)),
    }),
    [to],
  );
}
