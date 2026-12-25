import { messageOf, newId } from "@twodb/app-kit/lib";
import type { PromptPartInput } from "../api/worker.ts";
import type { Mention } from "./compose.ts";
import type { ChatHost } from "./host.ts";
import type { Filled } from "./questions.ts";

export interface NewFile {
  id: string;
  name: string;
  kind: string;
  size: number;
  /** Once it was sent. */
  part?: PromptPartInput;
  error?: string;
}
/** What was written in a chat and not sent. */
export interface Draft {
  text: string;
  mentions: Mention[];
  files: NewFile[];
  /** The waiting message that is being changed. */
  changing?: string;
  /** Of questions, by question and field. */
  filled: Record<string, Record<string, Filled>>;
}
const NO_DRAFT: Draft = { text: "", mentions: [], files: [], filled: {} };

/** Kept as long as the page, so it is still there when one comes back to a chat. */
const drafts = new Map<string, Draft>();
const tell = new Set<() => void>();
export const draftOf = (chat: string) => drafts.get(chat) ?? NO_DRAFT;
export function changeDraft(chat: string, change: Partial<Draft> | ((d: Draft) => Partial<Draft>)) {
  const old = draftOf(chat);
  const next = { ...old, ...(typeof change === "function" ? change(old) : change) };
  if (!next.text && !next.files.length && !next.changing && !Object.keys(next.filled).length) drafts.delete(chat);
  else drafts.set(chat, next);
  for (const t of [...tell]) t();
}
export function watchDrafts(f: () => void) {
  tell.add(f);
  return () => void tell.delete(f);
}
/** Whether something was written that is only on this page. */
export const hasDraft = () => [...drafts.values()].some((d) => d.text.trim() || d.files.length);

/** Adds text and files from elsewhere to what is written there. */
export function addToDraft(chat: string, host: Pick<ChatHost, "upload">, more: { text: string; files: readonly File[] }) {
  if (more.text) changeDraft(chat, (d) => ({ text: d.text.trim() ? `${d.text.trimEnd()}\n${more.text}` : more.text }));
  addFiles(chat, host, more.files);
}

/** The worker takes at most this much. */
const LARGEST = 20_000_000;
/** Sends them at once, so the message does not have to wait for them. */
export function addFiles(chat: string, host: Pick<ChatHost, "upload">, chosen: readonly File[]) {
  for (const f of host.upload ? chosen : []) {
    const file: NewFile = { id: newId(), name: f.name || "Pasted file", kind: f.type || "application/octet-stream", size: f.size };
    if (f.size > LARGEST) file.error = "Larger than 20 MB";
    changeDraft(chat, (d) => ({ files: [...d.files, file] }));
    if (file.error) continue;
    const change = (more: Partial<NewFile>) => changeDraft(chat, (d) => ({ files: d.files.map((x) => (x.id === file.id ? { ...x, ...more } : x)) }));
    host.upload!(f).then((to) => change({ part: { type: "upload", id: to, name: file.name, kind: file.kind } }), (e) => change({ error: messageOf(e) }));
  }
}
