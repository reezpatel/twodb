import { dayAt, type Day } from "@twodb/app-kit/lib";
import type { Shown } from "./nora.ts";

/** What is drawn in the chat, from old to new. */
export type Entry = { kind: "day"; key: string; day: Day } | { kind: "new"; key: string } | { kind: "message"; key: string; message: Shown; /** The first one of several from the same side. */ first: boolean };
const TOGETHER = 5 * 60_000;

/** `newAfter`: the number of the last message that was seen when the chat was opened. */
export function entries(messages: readonly Shown[], zone: string, newAfter?: number): Entry[] {
  const out: Entry[] = [];
  let day: Day | undefined;
  let before: Shown | undefined;
  let marked = newAfter === undefined;
  for (const m of messages) {
    const today = dayAt(m.at, zone);
    if (today !== day) {
      day = today;
      out.push({ kind: "day", key: `day-${today}-${m.id}`, day: today });
      before = undefined;
    }
    if (!marked && m.nora && m.number > newAfter!) {
      marked = true;
      out.push({ kind: "new", key: "new" });
      before = undefined;
    }
    out.push({ kind: "message", key: m.id, message: m, first: !before || before.nora !== m.nora || m.at - before.at > TOGETHER });
    before = m;
  }
  return out;
}
/** The number of the last seen message, if this many of Nora are new. */
export function lastSeen(messages: readonly Shown[], unread: number): number | undefined {
  if (!unread) return undefined;
  const hers = messages.filter((m) => m.nora);
  const first = hers[Math.max(0, hers.length - unread)];
  return first && first.number - 1;
}
