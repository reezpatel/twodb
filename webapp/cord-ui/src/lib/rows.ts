import { dayAt, type Day } from "@twodb/app-kit/lib";
import type { MessageInfo } from "../api/cord.ts";

/** What is drawn in a chat, from old to new. */
export type Entry =
  | { kind: "day"; key: string; day: Day }
  | { kind: "new"; key: string }
  | { kind: "notice"; key: string; info: MessageInfo }
  | { kind: "message"; key: string; info: MessageInfo; /** The first one of several from the same person. */ first: boolean };

const TOGETHER = 5 * 60_000;

/** `newAfter` is the number of the last message that was read when the chat was opened. */
export function entries(messages: MessageInfo[], zone: string, me: string, newAfter?: number): Entry[] {
  const out: Entry[] = [];
  let day: Day | undefined;
  let marked = newAfter === undefined;
  let before: MessageInfo | undefined;
  for (const info of messages) {
    const m = info.message;
    const today = dayAt(m.sent_at, zone);
    if (today !== day) {
      day = today;
      out.push({ kind: "day", key: "day-" + today + "-" + m.id, day: today });
      before = undefined;
    }
    if (!marked && (m.number ?? Infinity) > newAfter! && m.sender_id !== me && m.kind !== "notice") {
      marked = true;
      out.push({ kind: "new", key: "new" });
      before = undefined;
    }
    if (m.kind === "notice") {
      out.push({ kind: "notice", key: m.id, info });
      before = undefined;
      continue;
    }
    const first = !before || before.message.sender_id !== m.sender_id || before.message.via !== m.via || m.sent_at - before.message.sent_at > TOGETHER;
    out.push({ kind: "message", key: m.id, info, first });
    before = info;
  }
  return out;
}
