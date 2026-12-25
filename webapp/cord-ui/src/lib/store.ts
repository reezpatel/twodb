import { codeOf, messageOf, newId, type Id } from "@twodb/app-kit/lib";
import type { AttachmentRow, CallRow, ChatInfo, Happened, MessageInfo, MessagePage, MessageRow, MyChatRow, Overview, PersonRow, PreferenceRow, ReceiptRow } from "../api/cord.ts";
import type { Area, Host } from "../host.ts";
import { again, line } from "./again.ts";

export type ChatId = Id<"ChatRow">;
export type MessageId = Id<"MessageRow">;

/** A chat, or one of its threads. */
export interface Place {
  chat: ChatId;
  thread: MessageId | null;
}
export const keyOf = (p: Place) => (p.thread ? `${p.chat}/${p.thread}` : p.chat);

/** The part of a chat that is in memory, from old to new, without holes. */
export interface Part {
  messages: MessageInfo[];
  before: boolean;
  after: boolean;
  loading: boolean;
  error?: string;
  /** Of a thread: the message it hangs on, also if it is not in `messages`. */
  top?: MessageInfo;
}
/** A file that a message will have. */
export interface NewFile {
  id: Id<"AttachmentRow">;
  data: Blob;
  name: string;
  kind: string;
  width: number | null;
  height: number | null;
  millis: number | null;
  preview: string;
  /** An address in this page, to show it before it is sent. */
  local?: string;
}
export interface Upload {
  file: NewFile;
  row: AttachmentRow;
  /** From 0 to 1. */
  progress: number;
  error?: string;
  done?: boolean;
}
/** A message that the server does not have yet. */
export interface Waiting {
  message: MessageRow;
  attachments: AttachmentRow[];
  quote: MessageInfo["quote"];
  /** Why the server refused it. Without it, it is still tried. */
  error?: string;
}
export interface Draft {
  text: string;
  files: NewFile[];
  quote: MessageInfo | null;
  editing: MessageInfo | null;
  /** What was being written before something was edited. */
  kept: string;
  also: boolean;
}
export const NO_DRAFT: Draft = { text: "", files: [], quote: null, editing: null, kept: "", also: false };

export interface State {
  overview?: Omit<Overview, "chats" | "people">;
  people: Map<string, PersonRow>;
  chats: Map<ChatId, ChatInfo>;
  parts: Map<string, Part>;
  waiting: Waiting[];
  uploads: Map<string, Upload>;
  drafts: Map<string, Draft>;
  /** Until when somebody is typing, by the key of the place. */
  typing: Map<string, Map<string, number>>;
  presence: Map<string, { online: boolean; lastSeen: number | null }>;
  /** How far the user has read here, which the server may not know yet. */
  read: Map<string, number>;
  /** Changes that are shown before the server has confirmed them. */
  changes: Change[];
  online: boolean;
  /** Why nothing can be shown at all. */
  error?: string;
}
interface Change {
  message?: MessageId;
  chat?: ChatId;
  info?: (m: MessageInfo) => MessageInfo;
  about?: (c: ChatInfo) => ChatInfo;
}
export type CallNews = { ringing: CallRow } | { changed: CallRow };

interface Options {
  host: Host;
  me: Id<"User">;
  /** Something of these lists may have changed. */
  onNews?: (areas: Area[]) => void;
  onCall?: (news: CallNews) => void;
  /** For an error that nobody else sees, such as the end of the session. */
  onError?: (e: unknown) => void;
  /** Milliseconds; shorter in tests. */
  retry?: number;
  /** After so much silence the connection is given up. */
  silence?: number;
}

const PAGE = 50;
/** So many messages are kept of one place. */
const MOST = 300;
const TYPING_FOR = 6_000;
/** The server says something at least every 30 seconds. */
const SILENCE = 45_000;
const ALL = Number.MAX_SAFE_INTEGER;
const number = (m: MessageInfo | undefined) => m?.message.number ?? 0;
/** Those that did not change stay the same objects, so they are not drawn again. */
function sameAs(old: MessageInfo[], news: MessageInfo[]): MessageInfo[] {
  const known = new Map(old.map((m) => [m.message.id, m]));
  return news.map((m) => {
    const o = known.get(m.message.id);
    return o && JSON.stringify(o) === JSON.stringify(m) ? o : m;
  });
}
const EMPTY: Part = { messages: [], before: false, after: false, loading: true };

/** Everything the screens show, and all changes of it. Without React and without the browser. */
export class Store {
  readonly host: Host;
  readonly me: Id<"User">;
  readonly device = newId();
  state: State = { people: new Map(), chats: new Map(), parts: new Map(), waiting: [], uploads: new Map(), drafts: new Map(), typing: new Map(), presence: new Map(), read: new Map(), changes: [], online: false };
  private options: Options;
  private listeners = new Set<() => void>();
  private stop = new AbortController();
  private wake = () => {};
  private cut = () => {};
  private readers = new Map<string, () => Promise<void>>();
  private lines = new Map<string, ReturnType<typeof line>>();
  private looking: Place | null = null;
  private visible = true;
  private lastTyped = 0;
  private arrived = new Set<ChatId>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: Options) {
    this.options = options;
    this.host = options.host;
    this.me = options.me;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  private set(part: Partial<State>) {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((l) => l());
  }
  private put<K extends "chats" | "parts" | "uploads" | "drafts" | "presence" | "read" | "typing">(name: K, key: string, value: (State[K] extends Map<string, infer V> ? V : never) | undefined) {
    const next = new Map(this.state[name] as Map<string, unknown>);
    if (value === undefined) next.delete(key);
    else next.set(key, value);
    this.set({ [name]: next } as unknown as Partial<State>);
  }
  /** Once, after a while; asked again meanwhile, it does not take longer. */
  private soon(name: string, ms: number, run: () => void) {
    if (this.timers.has(name)) return;
    this.timers.set(name, setTimeout(() => (this.timers.delete(name), run()), ms));
  }

  //== Connection
  /** Stays connected until `end`. */
  start() {
    void this.connect();
  }
  end() {
    this.stop.abort();
    this.timers.forEach((t) => clearTimeout(t));
    this.wake();
  }
  /** The network may be back, so do not wait any longer. */
  tryNow = () => this.wake();
  /** Something did not get through. The connection may only look as if it was there, so make a new one instead of waiting for silence. */
  doubt = () => this.cut();
  private async connect() {
    const first = this.options.retry ?? 1000;
    let wait = first;
    while (!this.stop.signal.aborted) {
      const here = new AbortController();
      const end = () => here.abort();
      this.cut = end;
      this.stop.signal.addEventListener("abort", end);
      let silence: ReturnType<typeof setTimeout> | undefined;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(end, this.options.silence ?? SILENCE);
      };
      let error: unknown;
      heard();
      try {
        await this.host.stream(
          "cord.live",
          { device: this.device },
          (piece) => {
            if (!this.state.online && piece === "Still") {
              wait = first;
              this.set({ online: true, presence: new Map() });
              this.tellLooking();
              void this.loadAll();
              void this.sendWaiting();
            } else this.heard(piece);
          },
          here.signal,
          heard,
        );
      } catch (e) {
        error = e;
      }
      clearTimeout(silence);
      this.stop.signal.removeEventListener("abort", end);
      if (this.stop.signal.aborted) return;
      this.set({ online: false, typing: new Map(), ...(this.state.overview || codeOf(error) === "cancelled" ? {} : { error: messageOf(error) }) });
      this.options.onError?.(error);
      // Not all browsers at the same moment, after the server was away.
      const ms = wait * (0.7 + Math.random() * 0.6);
      wait = Math.min(wait * 2, first * 20);
      await new Promise<void>((ok) => {
        const t = setTimeout(ok, ms);
        this.wake = () => (clearTimeout(t), ok());
      });
    }
  }
  private heard(piece: Happened) {
    if (piece === "Still") return;
    if (piece === "Missed") return void this.loadAll();
    if (piece === "ChangedElsewhere") return void this.loadOverview();
    if ("Changed" in piece) {
      const { chat, message } = piece.Changed;
      void this.chatChanged(chat, message);
    } else if ("Receipt" in piece) this.receipt(piece.Receipt.receipt);
    else if ("Typing" in piece) this.typed(piece.Typing);
    else if ("Presence" in piece) this.put("presence", piece.Presence.user, { online: piece.Presence.online, lastSeen: piece.Presence.last_seen });
    else if ("Ringing" in piece) this.options.onCall?.({ ringing: piece.Ringing.call });
    else if ("CallChanged" in piece) {
      this.options.onCall?.({ changed: piece.CallChanged.call });
      this.options.onNews?.(["calls"]);
    }
  }

  //== Reading
  private reader(name: string, read: () => Promise<void>, gap = 0): Promise<void> {
    let r = this.readers.get(name);
    if (!r) this.readers.set(name, (r = again(() => read().catch((e) => void this.options.onError?.(e)), gap)));
    return r();
  }
  /** Everything that is shown. Afterwards nothing was missed, however long there was no connection. */
  private async loadAll() {
    await Promise.all([this.loadOverview(), ...[...this.state.parts.keys()].map((k) => this.refresh(k))]);
    this.options.onNews?.(["threads", "starred", "calls", "media", "search"]);
  }
  private loadOverview() {
    return this.reader("start", async () => {
      try {
        const { people, chats, ...overview } = await this.host.call("cord.start", {});
        this.set({ overview, people: new Map(people.map((p) => [p.id, p])), chats: new Map(chats.map((c) => [c.chat.id, c])), error: undefined });
        for (const c of chats) if (number(c.last ?? undefined)) this.arrivedAt(c.chat.id);
      } catch (e) {
        if (!this.state.overview) this.set({ error: messageOf(e) });
        throw e;
      }
    });
  }
  loadChat(chat: ChatId): Promise<void> {
    return this.reader("chat " + chat, async () => {
      try {
        this.put("chats", chat, await this.host.call("cord.chat.get", { id: chat }));
      } catch (e) {
        if (codeOf(e) !== "cord.not_found") throw e;
        this.forget(chat);
      }
    }, 200);
  }
  /** After leaving or deleting it here. */
  gone(chat: ChatId) {
    this.forget(chat);
  }
  /** The user is not in this chat any more, or it is deleted. */
  private forget(chat: ChatId) {
    const ours = (key: string) => key === chat || key.startsWith(chat + "/");
    const without = <V,>(m: Map<string, V>) => new Map([...m].filter(([k]) => !ours(k)));
    this.set({ chats: without(this.state.chats), parts: without(this.state.parts), drafts: without(this.state.drafts), read: without(this.state.read), waiting: this.state.waiting.filter((w) => w.message.chat_id !== chat) });
  }
  private async chatChanged(chat: ChatId, message: MessageId | null) {
    this.arrivedAt(chat);
    const parts = [...this.state.parts.keys()].filter((k) => k === chat || k.startsWith(chat + "/"));
    await Promise.all([this.loadChat(chat), ...parts.map((k) => this.refresh(k))]);
    const news: Area[] = ["starred", "media"];
    // A message that is not the last one of the chat may be a reply in a thread.
    if (!message || this.state.chats.get(chat)?.last?.message.id !== message) news.push("threads"), this.countThreads();
    this.options.onNews?.(news);
  }
  /** How many threads have something new. */
  private countThreads() {
    this.soon("threads", 400, () =>
      void this.reader("threads", async () => {
        const page = await this.host.call("cord.thread.list", { unread: true, count: 100 });
        if (this.state.overview) this.set({ overview: { ...this.state.overview, threads: page.messages.length } });
      }),
    );
  }

  //== One place
  private inLine<T>(key: string, work: () => Promise<T>): Promise<T> {
    let l = this.lines.get(key);
    if (!l) this.lines.set(key, (l = line()));
    return l(work);
  }
  private place(key: string): Place {
    const [chat, thread] = key.split("/") as [string, string?];
    return { chat, thread: thread ?? null };
  }
  private list(key: string, more: { before?: number; after?: number; around?: MessageId; count: number }): Promise<MessagePage> {
    return this.host.call("cord.message.list", { ...this.place(key), ...more });
  }
  /** What comes for a chat that is gone meanwhile is left out. */
  private show(key: string, part: Partial<Part>) {
    const old = this.state.parts.get(key);
    if (old) this.put("parts", key, { ...old, ...part });
  }
  /**
   * Opens a chat or thread: at a message, at the first one that was not read, or at the end. Gives where to go. Fails if this
   * message does not exist.
   */
  open(place: Place, at?: MessageId | "end"): Promise<{ key: string; after?: number }> {
    const key = keyOf(place);
    const chat = this.state.chats.get(place.chat);
    const old = this.state.parts.get(key);
    if (!old || old.error) this.put("parts", key, { ...EMPTY, ...old, loading: true, error: undefined });
    return this.inLine(key, async () => {
      try {
        const now = this.state.parts.get(key);
        if (at === "end") {
          if (!now || now.after || now.error) this.take(key, await this.list(key, { count: PAGE }));
          return { key: "end" };
        }
        if (at) {
          if (!now?.messages.some((m) => m.message.id === at)) this.take(key, await this.list(key, { around: at, count: PAGE }));
          else void this.refresh(key);
          return { key: at };
        }
        const read = Math.max(this.state.read.get(key) ?? 0, chat?.mine?.read ?? 0, chat?.mine?.cleared ?? 0);
        const unread = place.thread ? 0 : this.unreadOf(place.chat);
        if (unread > PAGE - 10) {
          // Too far up for one page, so from there on in both directions.
          const [newer, older] = [await this.list(key, { after: read, count: PAGE }), await this.list(key, { before: read + 1, count: 20 })];
          this.take(key, { ...older, messages: [...newer.messages, ...older.messages], more_after: newer.more_after });
          return { key: "new", after: read };
        }
        if (now && !now.after && now.messages.length && !place.thread) void this.refresh(key);
        else this.take(key, await this.list(key, { count: PAGE }));
        if (place.thread) {
          // Only how many are new is known here, not from where on.
          const { messages, top } = this.state.parts.get(key) ?? EMPTY;
          const news = top?.thread?.unread ?? 0;
          const old = news ? messages.filter((m) => m.message.sender_id !== this.me && !m.message.deleted_at && m.message.id !== place.thread).at(-news) : undefined;
          return old ? { key: "new", after: number(old) - 1 } : { key: "end" };
        }
        return unread ? { key: "new", after: read } : { key: "end" };
      } catch (e) {
        // A message that is not there leaves what was shown.
        if (at && codeOf(e) === "cord.not_found" && this.state.parts.get(key)?.messages.length) this.show(key, { loading: false });
        else this.show(key, { loading: false, error: messageOf(e) });
        throw e;
      }
    });
  }
  private take(key: string, page: MessagePage) {
    const messages = page.messages.toReversed();
    this.show(key, { messages, before: page.more_before, after: page.more_after, loading: false, error: undefined, ...this.topOf(key, messages) });
    void this.needTop(key);
  }
  private topOf(key: string, messages: MessageInfo[]): Pick<Part, "top"> {
    const { thread } = this.place(key);
    const top = thread && messages.find((m) => m.message.id === thread);
    return top ? { top } : {};
  }
  /** In a long thread, its first message is not on the last page. */
  private async needTop(key: string) {
    const { thread } = this.place(key);
    const part = this.state.parts.get(key);
    if (!thread || !part || part.messages.some((m) => m.message.id === thread)) return;
    const page = await this.list(key, { around: thread, count: 1 }).catch(() => undefined);
    if (page?.messages[0]) this.show(key, { top: page.messages[0] });
  }
  /** Loads what is shown again, and what is new at the end. */
  refresh(key: string): Promise<void> {
    return this.reader("part " + key, () =>
      this.inLine(key, async () => {
        const part = this.state.parts.get(key);
        if (!part || part.error) return;
        const from = number(part.messages[0]);
        let messages: MessageInfo[] = [];
        let page: MessagePage | undefined;
        let before = part.after && part.messages.length ? number(part.messages.at(-1)) + 1 : undefined;
        do {
          page = await this.list(key, { ...(before === undefined ? {} : { before }), count: 100 });
          messages = [...page.messages.toReversed(), ...messages];
          before = number(messages[0]);
        } while (page.more_before && before > from && messages.length < MOST + 100);
        const kept = part.messages.length >= PAGE - 1 ? messages.filter((m) => number(m) >= from) : messages;
        this.show(key, { messages: sameAs(this.state.parts.get(key)?.messages ?? [], kept), before: page.more_before || kept.length < messages.length, loading: false, ...this.topOf(key, messages) });
        void this.needTop(key);
        this.noLongerTyping(key, kept.at(-1));
      }).catch((e) => {
        // Such as a thread whose chat is gone. `loadChat` takes care of it.
        if (codeOf(e) !== "cord.not_found") throw e;
      }), 150);
  }
  older(key: string) {
    return this.more(key, "before");
  }
  newer(key: string) {
    return this.more(key, "after");
  }
  private more(key: string, side: "before" | "after"): Promise<void> {
    const part = this.state.parts.get(key);
    if (!part?.[side] || part.loading) return Promise.resolve();
    this.show(key, { loading: true });
    return this.inLine(key, async () => {
      const now = this.state.parts.get(key);
      if (!now?.[side]) return this.show(key, { loading: false });
      try {
        const edge = number(side === "before" ? now.messages[0] : now.messages.at(-1));
        const page = await this.list(key, { [side]: edge, count: PAGE });
        const news = page.messages.toReversed();
        const messages = side === "before" ? [...news, ...now.messages] : [...now.messages, ...news];
        const extra = messages.length - MOST;
        // What is far away on the other side is loaded again when it is needed.
        const kept = extra > 0 ? (side === "before" ? messages.slice(0, MOST) : messages.slice(extra)) : messages;
        this.show(key, { messages: kept, loading: false, before: side === "before" ? page.more_before : now.before || extra > 0, after: side === "after" ? page.more_after : now.after || extra > 0, ...this.topOf(key, kept) });
      } catch (e) {
        this.show(key, { loading: false });
        this.options.onError?.(e);
        // Otherwise it would be asked again at once, as the edge is still near.
        await new Promise((ok) => setTimeout(ok, this.options.retry ?? 1000));
      }
    });
  }
  /** While the newest ones are seen, the oldest are not needed any more. */
  trim(key: string) {
    const part = this.state.parts.get(key);
    if (part && !part.after && !part.loading && part.messages.length > MOST - PAGE) this.show(key, { messages: part.messages.slice(-2 * PAGE), before: true });
  }

  //== What the user has seen
  /** What the user looks at, or nothing. */
  look(place: Place | null) {
    if ((place && keyOf(place)) === (this.looking && keyOf(this.looking))) return;
    this.looking = place;
    this.tellLooking();
  }
  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.tellLooking();
    if (visible && !this.state.online) this.wake();
  }
  private tellLooking() {
    this.soon("looking", 50, () => {
      if (!this.state.online) return;
      const place = this.visible ? this.looking : null;
      void this.host.call("cord.live.looking", { device: this.device, chat: place?.chat ?? null, thread: place?.thread ?? null, hidden: !this.visible }).catch(() => {});
    });
  }
  /** Everything up to this number was on the screen. */
  seen(place: Place, upTo: number) {
    const key = keyOf(place);
    const before = this.state.read.get(key) ?? 0;
    const mine = this.state.chats.get(place.chat)?.mine;
    if (!this.visible || (upTo <= before && !(mine?.unread_mark && !place.thread))) return;
    if (upTo > before) this.put("read", key, upTo);
    this.host.onRead?.(place, upTo);
    this.soon("read " + key, 250, () => void this.tellRead(place));
  }
  private async tellRead(place: Place) {
    const key = keyOf(place);
    const upTo = this.state.read.get(key) ?? 0;
    const chat = this.state.chats.get(place.chat);
    if (!place.thread && chat && upTo <= (chat.mine?.read ?? 0) && !chat.mine?.unread_mark) return;
    try {
      await this.host.call("cord.message.read", { ...place, number: upTo });
    } catch (e) {
      // It is told again with the next message, or after connecting again.
      if (codeOf(e) !== "offline") this.options.onError?.(e);
      return;
    }
    if (place.thread) this.countThreads(), this.options.onNews?.(["threads"]), void this.refresh(place.chat);
    else void this.loadChat(place.chat);
  }
  /** How many messages are new in a chat, with what this page knows better than the server. */
  unreadOf(chat: ChatId): number {
    const c = this.state.chats.get(chat);
    if (!c) return 0;
    const read = this.state.read.get(chat) ?? 0;
    if (read <= Math.max(c.mine?.read ?? 0, c.mine?.cleared ?? 0)) return c.unread;
    if (read >= number(c.last ?? undefined)) return 0;
    const part = this.state.parts.get(chat);
    if (!part || part.after) return c.unread;
    return part.messages.filter((m) => number(m) > read && m.message.sender_id !== this.me && !m.message.deleted_at && ["text", "voice"].includes(m.message.kind)).length;
  }
  private arrivedAt(chat: ChatId) {
    this.arrived.add(chat);
    this.soon("arrived", 200, () => {
      const chats = [...this.arrived].map((chat) => ({ chat, number: ALL }));
      this.arrived.clear();
      void this.host.call("cord.message.arrived", { chats }).catch(() => {});
    });
  }
  private receipt(r: ReceiptRow) {
    const c = this.state.chats.get(r.chat_id);
    if (!c || r.user_id === this.me) return;
    this.put("chats", r.chat_id, { ...c, receipts: [...c.receipts.filter((x) => x.user_id !== r.user_id), r] });
  }

  //== Typing
  typing(place: Place) {
    if (Date.now() - this.lastTyped < 3000 || !this.state.online) return;
    this.lastTyped = Date.now();
    void this.host.call("cord.live.typing", { ...place }).catch(() => {});
  }
  private typed({ chat, thread, user }: { chat: ChatId; thread: MessageId | null; user: string }) {
    if (user === this.me) return;
    const key = keyOf({ chat, thread });
    this.put("typing", key, new Map(this.state.typing.get(key)).set(user, Date.now() + TYPING_FOR));
    setTimeout(() => {
      const now = this.state.typing.get(key);
      if (!now) return;
      const left = new Map([...now].filter(([, until]) => until > Date.now()));
      if (left.size < now.size) this.put("typing", key, left.size ? left : undefined);
    }, TYPING_FOR + 20);
  }
  private noLongerTyping(key: string, last: MessageInfo | undefined) {
    const now = this.state.typing.get(key);
    if (!last || !now?.has(last.message.sender_id)) return;
    const left = new Map(now);
    left.delete(last.message.sender_id);
    this.put("typing", key, left.size ? left : undefined);
  }

  //== Writing
  draft(key: string): Draft {
    return this.state.drafts.get(key) ?? NO_DRAFT;
  }
  setDraft(key: string, part: Partial<Draft>) {
    const next = { ...this.draft(key), ...part };
    this.put("drafts", key, next.text || next.files.length || next.quote || next.editing || next.also ? next : undefined);
  }
  /** Something would be lost if the page went away. */
  hasUnsaved(): boolean {
    return this.state.waiting.length > 0 || [...this.state.uploads.values()].some((u) => !u.done && !u.error) || [...this.state.drafts.values()].some((d) => d.text.trim() || d.files.length);
  }
  /** Shown at once, and sent as soon as possible. Gives its id. */
  send(place: Place, what: { text: string; files?: NewFile[]; quote?: MessageInfo | null; also?: boolean; voice?: boolean }): MessageId {
    const id = newId<"MessageRow">();
    const q = what.quote?.message;
    const message: MessageRow = {
      id, chat_id: place.chat, thread_id: place.thread, also_in_chat: !!place.thread && !!what.also, quote_id: q?.id ?? null, sender_id: this.me, kind: what.voice ? "voice" : "text", text: what.text,
      number: null, call_id: null, notice: null, forwarded: false, via: null, sent_at: Date.now(), edited_at: null, deleted_at: null,
    };
    const files = what.files ?? [];
    const attachments = files.map((f, i): AttachmentRow => ({ id: f.id, chat_id: place.chat, message_id: id, file: newId<"File">(), name: f.name, kind: f.kind, size: f.data.size, width: f.width, height: f.height, millis: f.millis, preview: f.preview, place: String.fromCharCode(97 + i / 26, 97 + (i % 26)), arrived: false }));
    const uploads = new Map(this.state.uploads);
    attachments.forEach((row, i) => uploads.set(row.id, { file: files[i]!, row, progress: 0 }));
    this.set({ uploads, waiting: [...this.state.waiting, { message, attachments, quote: q ? { id: q.id, sender: q.sender_id, kind: q.kind, text: q.text, deleted: false } : null }] });
    void this.sendWaiting();
    return id;
  }
  /** In each chat one after the other, so the order stays. */
  private async sendWaiting() {
    await Promise.all([...new Set(this.state.waiting.map((w) => w.message.chat_id))].map((c) => this.reader("send " + c, () => this.sendChat(c))));
  }
  private async sendChat(chat: ChatId) {
    for (;;) {
      const next = this.state.waiting.find((w) => w.message.chat_id === chat && !w.error);
      if (!next) return;
      const id = next.message.id;
      try {
        const info = await this.host.call("cord.message.send", { message: next.message, attachments: next.attachments });
        await this.sent(info);
        for (const a of next.attachments) void this.upload(a.id);
      } catch (e) {
        // It stays, and is sent when there is a connection again. With the same id, so it never comes twice.
        if (["offline", "timeout", "too_many_requests", "server.stopping"].includes(codeOf(e) ?? "")) {
          if (codeOf(e) === "offline" && this.state.online) this.doubt();
          this.soon("send again", (this.options.retry ?? 1000) * 3, () => void this.sendWaiting());
          return;
        }
        this.options.onError?.(e);
        this.set({ waiting: this.state.waiting.map((w) => (w.message.id === id ? { ...w, error: messageOf(e) } : w)) });
      }
    }
  }
  /** Puts the answer into the chat before the waiting one goes away, so nothing jumps. */
  private async sent(info: MessageInfo) {
    const m = info.message;
    const keys = [...(!m.thread_id || m.also_in_chat ? [m.chat_id] : []), ...(m.thread_id ? [`${m.chat_id}/${m.thread_id}`] : [])];
    await Promise.all(
      keys.map((key) =>
        this.inLine(key, async () => {
          const part = this.state.parts.get(key);
          if (!part || part.after || part.error || part.messages.some((x) => x.message.id === m.id)) return;
          this.show(key, { messages: [...part.messages, info].sort((a, b) => number(a) - number(b)) });
        }),
      ),
    );
    this.set({ waiting: this.state.waiting.filter((w) => w.message.id !== m.id) });
  }
  sendAgain(id: MessageId) {
    this.set({ waiting: this.state.waiting.map((w) => (w.message.id === id ? { ...w, error: undefined } : w)) });
    void this.sendWaiting();
  }
  throwAway(id: MessageId) {
    const gone = this.state.waiting.find((w) => w.message.id === id);
    const uploads = new Map(this.state.uploads);
    gone?.attachments.forEach((a) => uploads.delete(a.id));
    this.set({ uploads, waiting: this.state.waiting.filter((w) => w.message.id !== id) });
  }
  private stops = new Map<string, AbortController>();
  /** Sends the file of a message that the server knows already. Also for another try. */
  upload(id: string): Promise<void> {
    return this.inLine("uploads", async () => {
      const u = this.state.uploads.get(id);
      if (!u || u.done) return;
      const stop = new AbortController();
      this.stops.set(id, stop);
      const change = (part: Partial<Upload>) => this.state.uploads.has(id) && this.put("uploads", id, { ...this.state.uploads.get(id)!, ...part });
      change({ progress: 0, error: undefined });
      const at = { table: "cord__attachment", key: [id], file: u.row.file! };
      try {
        const link = await this.host.call("kernel.file.upload_link", { ...at, size: u.row.size, kind: u.row.kind });
        await this.host.sendFile(link, u.file.data, (progress) => change({ progress: Math.min(0.99, progress) }), stop.signal);
        await this.host.call("kernel.file.finish", at);
        await this.host.call("cord.message.uploaded", { attachment: id });
        change({ progress: 1, done: true });
      } catch (e) {
        if (!stop.signal.aborted) change({ error: messageOf(e) });
      }
      this.stops.delete(id);
    });
  }

  //== Changing. Shown at once, and taken back if the server refuses it: then it fails.
  private async change<T>(changes: Change[], work: () => Promise<T>, after: () => Promise<unknown>): Promise<T> {
    this.set({ changes: [...this.state.changes, ...changes] });
    try {
      const result = await work();
      await after();
      return result;
    } finally {
      this.set({ changes: this.state.changes.filter((c) => !changes.includes(c)) });
    }
  }
  private message<T>(m: MessageInfo, info: (m: MessageInfo) => MessageInfo, work: () => Promise<T>, news: Area[] = []): Promise<T> {
    const { id, chat_id: chat } = m.message;
    return this.change([{ message: id, info }], work, async () => {
      await Promise.all([this.loadChat(chat), ...[...this.state.parts.keys()].filter((k) => k.startsWith(chat)).map((k) => this.refresh(k))]);
      if (news.length) this.options.onNews?.(news);
    });
  }
  react(m: MessageInfo, emoji: string) {
    const [message, user] = [m.message.id, this.me];
    const on = !this.shown(m).reactions.some((r) => r.user_id === user && r.emoji === emoji);
    const change = (x: MessageInfo) => {
      const others = x.reactions.filter((r) => !(r.user_id === user && r.emoji === emoji));
      return { ...x, reactions: on ? [...others, { message_id: message, user_id: user, emoji, chat_id: m.message.chat_id, at: Date.now() }] : others };
    };
    return this.message(m, change, () => this.host.call("cord.message.react", { message, emoji, on }));
  }
  star(m: MessageInfo, on: boolean) {
    return this.message(m, (x) => ({ ...x, starred: on }), () => this.host.call("cord.message.star", { message: m.message.id, on }), ["starred"]);
  }
  edit(m: MessageInfo, text: string) {
    return this.message(m, (x) => ({ ...x, message: { ...x.message, text, edited_at: Date.now() } }), () => this.host.call("cord.message.edit", { id: m.message.id, text }));
  }
  delete(m: MessageInfo) {
    for (const a of m.attachments) this.stops.get(a.id)?.abort();
    return this.message(m, (x) => ({ ...x, attachments: [], reactions: [], quote: null, message: { ...x.message, text: "", deleted_at: Date.now() } }), () => this.host.call("cord.message.delete", { id: m.message.id }), ["starred", "media"]);
  }
  pin(chat: ChatId, message: MessageId, on: boolean) {
    return this.host.call("cord.message.pin", { message, on }).then(() => this.loadChat(chat));
  }
  follow(m: MessageInfo, on: boolean) {
    const info = (x: MessageInfo) => ({ ...x, thread: { replies: 0, last_at: 0, people: [], unread: 0, ...x.thread, follows: on } });
    return this.message(m, info, () => this.host.call("cord.thread.follow", { message: m.message.id, on }), ["threads"]);
  }
  /** Pinned, archived, muted and so on. */
  saveMine(chat: ChatId, part: Partial<MyChatRow>) {
    const old = (c: ChatInfo): MyChatRow => c.mine ?? { user_id: this.me, chat_id: chat, read: 0, cleared: 0, unread_mark: false, pinned: false, archived: false, muted_until: null, mentions: true };
    const c = this.state.chats.get(chat);
    if (!c) return Promise.resolve();
    const about = (c: ChatInfo) => ({ ...c, mine: { ...old(c), ...part } });
    return this.change([{ chat, about }], () => this.host.call("cord.chat.save_mine", { mine: { ...old(this.shownChat(c)), ...part } }), async () => {
      await Promise.all([this.loadChat(chat), ...(part.cleared ? [...this.state.parts.keys()].filter((k) => k.startsWith(chat)).map((k) => this.refresh(k)) : [])]);
    });
  }
  /** Without opening it. */
  async readAll(chat: ChatId) {
    const last = number(this.state.chats.get(chat)?.last ?? undefined);
    this.put("read", chat, Math.max(last, this.state.read.get(chat) ?? 0));
    await this.host.call("cord.message.read", { chat, thread: null, number: last });
    await this.loadChat(chat);
  }
  /** Hides everything that is there now. */
  clear(chat: ChatId) {
    return this.saveMine(chat, { cleared: Math.max(number(this.state.chats.get(chat)?.last ?? undefined), number(this.state.parts.get(chat)?.messages.at(-1))) });
  }
  savePreference(preference: PreferenceRow) {
    const before = this.state.overview;
    if (before) this.set({ overview: { ...before, preference } });
    return this.host.call("cord.preference.save", { preference }).then(
      () => this.loadAll(),
      (e) => {
        void this.loadOverview();
        throw e;
      },
    );
  }
  /** After a change by one of the methods for chats and people. */
  async afterChange(chat?: ChatId) {
    if (chat) await Promise.all([this.loadChat(chat), this.state.parts.has(chat) ? this.refresh(chat) : undefined]);
    else await this.loadOverview();
  }
  putChat(c: ChatInfo) {
    this.put("chats", c.chat.id, c);
  }

  //== With the changes that are on their way
  shown(m: MessageInfo): MessageInfo {
    return this.state.changes.reduce((x, c) => (c.info && c.message === m.message.id ? c.info(x) : x), m);
  }
  shownChat(c: ChatInfo): ChatInfo {
    return this.state.changes.reduce((x, change) => (change.about && change.chat === c.chat.id ? change.about(x) : x), c);
  }
}

/** The messages of a place with those that wait, as they are drawn. */
export function shownMessages(s: State, place: Place): MessageInfo[] {
  const part = s.parts.get(keyOf(place));
  if (!part) return [];
  const changes = s.changes.filter((c) => c.info);
  const there = changes.length ? part.messages.map((m) => changes.reduce((x, c) => (c.message === m.message.id ? c.info!(x) : x), m)) : part.messages;
  if (part.after) return there;
  const known = new Set(there.map((m) => m.message.id));
  const waiting = s.waiting.filter((w) => !known.has(w.message.id) && w.message.chat_id === place.chat && (place.thread ? w.message.thread_id === place.thread : !w.message.thread_id || w.message.also_in_chat));
  return waiting.length ? [...there, ...waiting.map((w): MessageInfo => ({ message: w.message, attachments: w.attachments, quote: w.quote, reactions: [], thread: null, call: null, starred: false }))] : there;
}

/** How far a message of the user is. */
export function sentState(m: MessageRow, chat: ChatInfo | undefined, people: Map<string, PersonRow>, waiting?: Waiting): "waiting" | "failed" | "sent" | "arrived" | "read" {
  if (m.number === null) return waiting?.error ? "failed" : "waiting";
  // Nobody knows how far an agent has read.
  const others = chat?.members.filter((x) => x.user_id !== m.sender_id && people.get(x.user_id)?.kind !== "agent") ?? [];
  if (!chat || !others.length) return "sent";
  const all = (what: "read" | "delivered") => others.every((o) => (chat.receipts.find((r) => r.user_id === o.user_id)?.[what] ?? 0) >= m.number!);
  if (all("read") && (!m.thread_id || m.also_in_chat)) return "read";
  return all("delivered") ? "arrived" : "sent";
}
