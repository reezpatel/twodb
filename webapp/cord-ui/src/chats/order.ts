import type { ChatInfo } from "../api/cord.ts";

export const timeOf = (c: ChatInfo) => c.last?.message.sent_at ?? c.chat.created_at;
/** The latest first. */
export const byTime = (a: ChatInfo, b: ChatInfo) => timeOf(b) - timeOf(a);
/** Pinned ones above all others. */
export const inList = (a: ChatInfo, b: ChatInfo) => Number(!!b.mine?.pinned) - Number(!!a.mine?.pinned) || byTime(a, b);
