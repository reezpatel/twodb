import { createContext, useContext } from "react";
import type { AttachmentRow, MessageInfo } from "../api/cord.ts";

/** What can be done with a message. The same object as long as the chat is open, so messages are not drawn again for it. */
export interface Actions {
  react: (m: MessageInfo, emoji: string) => void;
  quote: (m: MessageInfo) => void;
  thread: (m: MessageInfo) => void;
  edit: (m: MessageInfo) => void;
  copy: (m: MessageInfo) => void;
  star: (m: MessageInfo) => void;
  pin: (m: MessageInfo) => void;
  forward: (m: MessageInfo) => void;
  remove: (m: MessageInfo) => void;
  info: (m: MessageInfo) => void;
  select: (m: MessageInfo) => void;
  jump: (id: string) => void;
  view: (a: AttachmentRow) => void;
  person: (id: string) => void;
  call: (video: boolean) => void;
}
export const ActionsContext = createContext<Actions | null>(null);
export const useActions = () => useContext(ActionsContext)!;

/** Six are offered first. */
export const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
/** Those that were used last. Only as long as the page is open. */
let recent: string[] = [];
export const recentEmoji = () => recent;
export const usedEmoji = (emoji: string) => void (recent = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, 16));
