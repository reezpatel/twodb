/** A small server in memory for tests: one user and others, who can write, read and go away. Not part of the app. */
import { HostError, newId, type Id } from "@twodb/app-kit/lib";
import type { ChatInfo, Happened, MessageInfo, MessageRow } from "../api/cord.ts";
import type { Host } from "../host.ts";

export const ME = "01MAJME0000000000000000000";
export const BEN = "01MAJBEN000000000000000000";
export const CLEO = "01MAJC1E000000000000000000";
type Call = { method: string; params: any };

export class Fake {
  messages: MessageInfo[] = [];
  chats = new Map<string, ChatInfo>();
  calls: Call[] = [];
  /** Connections that are open now. */
  ears: { tell: (h: Happened) => void; end: (e: HostError) => void }[] = [];
  /** Every call waits so long. */
  delay = 0;
  offline = false;
  fail?: (method: string, params: any) => HostError | undefined;
  /** The answer gets lost after the change was made. */
  lose?: (method: string) => boolean;
  last = 0;

  chat(id: string, kind = "group", members = [ME, BEN, CLEO]): string {
    this.chats.set(id, {
      chat: { id, kind, one: null, two: null, title: "Garden", about: "", picture: null, who_writes: "all", created_by: ME, created_at: 1 },
      members: members.map((user_id) => ({ chat_id: id, user_id, admin: user_id === ME, added_by: ME, joined_at: 1 })),
      receipts: members.filter((m) => m !== ME).map((user_id) => ({ chat_id: id, user_id, delivered: 0, read: 0 })),
      pins: [], last: null, unread: 0, mentioned: false,
      mine: { user_id: ME, chat_id: id, read: 0, cleared: 0, unread_mark: false, pinned: false, archived: false, muted_until: null, mentions: true },
    });
    return id;
  }
  row(chat: string, sender: string, text: string, more: Partial<MessageRow> = {}): MessageRow {
    return { id: newId(), chat_id: chat, number: null, thread_id: null, also_in_chat: false, quote_id: null, sender_id: sender, kind: "text", text, call_id: null, notice: null, forwarded: false, via: null, sent_at: 1_750_000_000_000 + this.last * 1000, edited_at: null, deleted_at: null, ...more };
  }
  add(m: MessageRow, tell = true): MessageInfo {
    const old = this.messages.find((x) => x.message.id === m.id);
    if (old) return old;
    const info: MessageInfo = { message: { ...m, number: ++this.last }, attachments: [], reactions: [], quote: null, thread: null, call: null, starred: false };
    this.messages.push(info);
    if (tell) this.changed(m.chat_id, m.id);
    return info;
  }
  write(chat: string, sender: string, text: string, more?: Partial<MessageRow>) {
    return this.add(this.row(chat, sender, text, more));
  }
  many(chat: string, n: number, sender = BEN) {
    for (let i = 0; i < n; i++) this.add(this.row(chat, sender, `m${i + 1}`), false);
  }
  tell(h: Happened) {
    this.ears.forEach((e) => e.tell(h));
  }
  changed(chat: string, message: Id<"MessageRow"> | null = null) {
    this.tell({ Changed: { chat, message } });
  }
  /** The connection breaks, and nothing works until `offline` is false. */
  cut(offline = true) {
    this.offline = offline;
    this.ears.splice(0).forEach((e) => e.end(new HostError("offline", "The connection was lost.")));
  }
  private inChat = (m: MessageInfo, chat: string) => m.message.chat_id === chat && (!m.message.thread_id || m.message.also_in_chat);
  info(id: string): ChatInfo {
    const c = this.chats.get(id);
    if (!c) throw new HostError("cord.not_found", "It does not exist any more.");
    const read = Math.max(c.mine!.read, c.mine!.cleared);
    const all = this.messages.filter((m) => this.inChat(m, id) && m.message.number! > c.mine!.cleared);
    return { ...c, mine: { ...c.mine! }, last: this.copy(all.at(-1)) ?? null, unread: all.filter((m) => m.message.number! > read && m.message.sender_id !== ME && !m.message.deleted_at).length };
  }
  private copy<T>(x: T): T {
    return x === undefined ? x : structuredClone(x);
  }
  private answer(method: string, p: any): unknown {
    const find = (id: string) => this.messages.find((m) => m.message.id === id)!;
    const done = (m: MessageInfo) => (this.changed(m.message.chat_id, m.message.id), null);
    switch (method) {
      case "cord.start":
        return { people: [ME, BEN, CLEO].map((id) => ({ id, kind: "person", name: id === ME ? "Asha" : id === BEN ? "Ben" : "Cleo", about: "", picture: null, active: true, made_by: null })), chats: [...this.chats.keys()].map((c) => this.info(c)), preference: null, threads: 0, calls: false };
      case "cord.chat.get":
        return this.info(p.id);
      case "cord.message.list": {
        const all = this.messages.filter((m) => (p.thread ? m.message.thread_id === p.thread || m.message.id === p.thread : this.inChat(m, p.chat)) && (m.message.number! > this.info(p.chat).mine!.cleared || m.message.id === p.thread));
        const n = (m: MessageInfo) => m.message.number!;
        let found: MessageInfo[];
        if (p.around) {
          if (!all.some((m) => m.message.id === p.around)) throw new HostError("cord.not_found", "It does not exist any more.");
          const at = n(find(p.around));
          found = [...all.filter((m) => n(m) <= at).slice(-Math.ceil(p.count / 2)), ...all.filter((m) => n(m) > at).slice(0, Math.floor(p.count / 2))];
        } else if (p.after != null) found = all.filter((m) => n(m) > p.after).slice(0, p.count);
        else found = all.filter((m) => n(m) < (p.before ?? Infinity)).slice(-p.count);
        const [first, last] = [found[0], found.at(-1)];
        return this.copy({ messages: found.toReversed(), more_before: all.some((m) => n(m) < (first ? n(first) : (p.before ?? 0))), more_after: all.some((m) => n(m) > (last ? n(last) : (p.after ?? Infinity))), next: null });
      }
      case "cord.message.send": {
        const info = this.add(p.message);
        info.attachments = p.attachments;
        return this.copy(info);
      }
      case "cord.message.react": {
        const m = find(p.message);
        m.reactions = m.reactions.filter((r) => !(r.user_id === ME && r.emoji === p.emoji));
        if (p.on) m.reactions.push({ message_id: p.message, user_id: ME, emoji: p.emoji, chat_id: m.message.chat_id, at: 1 });
        return done(m);
      }
      case "cord.message.edit": {
        const m = find(p.id);
        Object.assign(m.message, { text: p.text, edited_at: 5 });
        return done(m);
      }
      case "cord.message.read": {
        const mine = this.info(p.chat).mine!;
        if (!p.thread) this.chats.get(p.chat)!.mine = { ...mine, read: Math.max(mine.read, p.number), unread_mark: false };
        return null;
      }
      case "cord.chat.save_mine":
        this.chats.get(p.mine.chat_id)!.mine = p.mine;
        this.tell("ChangedElsewhere");
        return null;
      case "cord.thread.list":
        return { messages: [], more_before: false, more_after: false, next: null };
      case "kernel.file.upload_link":
        return { url: "x", headers: [] };
      default:
        return null;
    }
  }
  private call = async (method: string, params: any): Promise<any> => {
    this.calls.push({ method, params: structuredClone(params) });
    if (this.delay) await new Promise((ok) => setTimeout(ok, this.delay));
    else await Promise.resolve();
    if (this.offline) throw new HostError("offline", "The server cannot be reached.");
    const error = this.fail?.(method, params);
    if (error) throw error;
    const answer = this.answer(method, params);
    if (this.lose?.(method)) throw new HostError("offline", "The answer was lost.");
    return answer;
  };
  of(method: string) {
    return this.calls.filter((c) => c.method === method).map((c) => c.params);
  }
  host = {
    canWorkOffline: false,
    call: this.call,
    stream: (_method: string, _params: unknown, tell: (h: Happened) => void, stop: AbortSignal, heard?: () => void) =>
      new Promise<void>((_, no) => {
        if (this.offline) return no(new HostError("offline", "The server cannot be reached."));
        const ear = { tell: (h: Happened) => (heard?.(), tell(h)), end: no };
        this.ears.push(ear);
        stop.addEventListener("abort", () => ((this.ears = this.ears.filter((e) => e !== ear)), no(new HostError("cancelled", "Stopped."))));
        queueMicrotask(() => ear.tell("Still"));
      }),
    sendFile: async (_to: unknown, _file: Blob, progress: (n: number) => void) => progress(1),
    onChange: () => () => {},
    openFile: () => {},
    readFile: async () => new Blob(),
    openPage: () => {},
    addressOf: (p: string) => p,
  } as unknown as Host;
}
