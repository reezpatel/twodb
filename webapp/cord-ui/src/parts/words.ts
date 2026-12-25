import type { Shows } from "@twodb/app-kit/lib";
import type { CallRow, MessageInfo, Notice } from "../api/cord.ts";

type NameOf = (id: string) => string;

/** What happened in the chat, as a sentence. */
export function noticeText(info: MessageInfo, me: string, nameOf: NameOf): string {
  const by = info.message.sender_id;
  const who = by === me ? "You" : nameOf(by);
  const whom = (id: string) => (id === me ? "you" : nameOf(id));
  const n = info.message.notice as Notice | null;
  if (!n) return "";
  if (n === "Created") return `${who} made this group`;
  if (n === "Left") return `${who} left`;
  if (n === "Pictured") return `${who} changed the picture`;
  if ("Added" in n) return `${who} added ${whom(n.Added.user)}`;
  if ("Removed" in n) return `${who} removed ${whom(n.Removed.user)}`;
  if ("Titled" in n) return `${who} named the group “${n.Titled.title}”`;
  if ("MadeAdmin" in n) return `${who} made ${whom(n.MadeAdmin.user)} an admin`;
  return `${who} pinned a message`;
}

/** `5 minutes`, `1 hour 5 minutes` */
export function lasted(ms: number): string {
  const s = Math.round(ms / 1000);
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  const some = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  if (s < 60) return some(s, "second");
  return [h && some(h, "hour"), m && some(m, "minute")].filter(Boolean).join(" ");
}
export function callText(c: CallRow, me: string): string {
  const what = c.video ? "Video call" : "Voice call";
  const mine = c.by === me;
  if (c.state === "ended" && c.answered_at && c.ended_at) return `${what}, ${lasted(c.ended_at - c.answered_at)}`;
  if (c.state === "running") return `${what}, going on`;
  if (c.state === "ringing") return `${what}, ringing`;
  if (c.state === "missed" || c.state === "cancelled") return mine ? `${what}, no answer` : `Missed ${what.toLowerCase()}`;
  if (c.state === "declined") return mine ? `${what}, declined` : `${what}, you declined`;
  if (c.state === "busy") return mine ? `${what}, busy` : `Missed ${what.toLowerCase()}`;
  return `${what}, it did not work`;
}
/** `last seen 14:20` */
export const seenText = (at: number, show: Shows, today = Date.now()) => {
  const minutes = Math.floor((today - at) / 60_000);
  return minutes < 1 ? "last seen just now" : minutes < 60 ? `last seen ${minutes} min ago` : `last seen ${show.short(at)}`;
};
export function typingText(names: string[]): string {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}
