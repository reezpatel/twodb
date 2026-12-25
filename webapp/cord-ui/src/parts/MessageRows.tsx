import { OpenRow, OpenRows } from "@twodb/blocks";
import type { ReactNode } from "react";
import type { MessageInfo } from "../api/cord.ts";
import { describe, oneLine, useCord, usePeople, useShows, useStore } from "./context.tsx";
import { Face } from "./Face.tsx";
import { useGo } from "./nav.ts";

/** Messages from different chats; each leads to its place. */
export function MessageRows({ label, messages, actions, after }: { label: string; messages: MessageInfo[]; actions?: (m: MessageInfo) => ReactNode; /** After the text, such as how many replies there are. */ after?: (m: MessageInfo) => string | undefined }) {
  const { me } = useCord();
  const { all, nameOf } = usePeople();
  const chats = useStore((s) => s.chats);
  const show = useShows();
  const go = useGo();
  return (
    <OpenRows label={label}>
      {messages.map((m) => {
        const chat = chats.get(m.message.chat_id);
        const where = chat ? describe(chat, me.user, all).title : "";
        const who = m.message.sender_id === me.user ? "You" : nameOf(m.message.sender_id);
        const more = after?.(m);
        return (
          <OpenRow
            key={m.message.id}
            title={chat?.chat.kind === "group" ? `${who} in ${where}` : m.message.sender_id === me.user ? `You to ${where}` : who}
            description={oneLine(m.message, nameOf, m.attachments) + (more ? ` · ${more}` : "")}
            lines={2}
            media={<Face id={m.message.sender_id} size="md" />}
            time={show.short(m.message.sent_at)}
            actions={actions?.(m)}
            onOpen={() => go.message(m.message)}
          />
        );
      })}
    </OpenRows>
  );
}
