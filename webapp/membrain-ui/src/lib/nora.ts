import { codeOf, messageOf, newId, type Host as AnyHost, type UploadLink } from "@twodb/app-kit/lib";
import type { ImageInfo, MessageInfo, Quote, Status } from "../api/membrain.ts";
import type { Area, Methods } from "../host.ts";
import { lastSeen } from "./entries.ts";
import { follow } from "./follow.ts";
import { setUnsaved } from "./unsaved.ts";
import { withIds, type Mention } from "./text.ts";

type Host = Pick<AnyHost<Methods, Area>, "call" | "stream" | "sendFile">;
type MessageId = MessageInfo["id"];

/** A message as it is drawn. One that the server does not have yet is `sending` or `refused`. */
export type Shown = Omit<MessageInfo, "state"> & { state: MessageInfo["state"] | "sending" | "refused"; why?: string };

export interface NewImage {
  id: ImageInfo["id"];
  name: string;
  size: number;
  kind: string;
  /** To show it before it was sent. */
  preview: string;
  /** From 0 to 1. */
  progress: number;
  arrived: boolean;
  error?: string;
}
/** What is being written. */
export interface Draft {
  text: string;
  mentions: Mention[];
  images: NewImage[];
  quote?: Quote;
  /** The waiting message that is changed, and what was written before that. */
  editing?: { id: MessageId; kept: string; mentions: Mention[] };
}
const NO_DRAFT: Draft = { text: "", mentions: [], images: [] };

export interface NoraState {
  /** From old to new, with those that are not sent yet at the end. */
  messages: readonly Shown[];
  /** The first messages have arrived. */
  ready: boolean;
  older: boolean;
  status: Status;
  about: string | null;
  /** Why nothing new comes at the moment. */
  offline: string | undefined;
  draft: Draft;
}
export const LARGEST_IMAGE = 20 << 20;
export const KINDS = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MOST_IMAGES = 10;
const PAGE = 60;

/** The conversation with Nora: what the server says, what was not sent yet, and what is being written. */
export class Nora {
  private known = new Map<string, MessageInfo>();
  private out: Shown[] = [];
  private at = 0;
  private state: NoraState = { messages: [], ready: false, older: false, status: "new", about: null, offline: undefined, draft: NO_DRAFT };
  private tell = new Set<() => void>();
  private stop: AbortController | undefined;
  private sending = false;
  private loading: Promise<void> | undefined;
  private seenTo: number | undefined;
  /** Of images that were sent from this page. */
  readonly previews = new Map<string, string>();
  private host: Host;
  private readonly pauses: number[] | undefined;
  constructor(host: Host, pauses?: number[]) {
    this.host = host;
    this.pauses = pauses;
  }

  now = () => this.state;
  watch = (f: () => void) => {
    this.tell.add(f);
    return () => void this.tell.delete(f);
  };
  private change(more: Partial<NoraState>, messages = false) {
    this.state = { ...this.state, ...more };
    if (messages) {
      const there = [...this.known.values()].filter((m) => m.state !== "removed").sort((a, b) => a.number - b.number);
      this.state.messages = [...there, ...this.out];
    }
    const { text, images, editing } = this.state.draft;
    setUnsaved(this, this.out.length > 0 || !!text.trim() || images.length > 0 || !!editing);
    for (const f of [...this.tell]) f();
  }

  /** `unread`: how many messages of Nora are new. Another `host` is for the same user in other spaces. */
  start(host = this.host, unread = 0) {
    this.host = host;
    this.unread = unread;
    this.stop?.abort();
    this.stop = new AbortController();
    const { signal } = this.stop;
    void this.pump();
    void follow(
      {
        pauses: this.pauses,
        offline: (why) => this.change({ offline: why }),
        open: (stop, heard) =>
          this.host.stream(
            "membrain.nora.open",
            { after: this.at, most: PAGE },
            (p) => {
              heard();
              if (p.kind === "still") return void this.pump();
              if (p.kind === "now") {
                // Only the first piece of a new beginning knows whether there are older ones.
                const older = this.state.ready ? this.state.older : p.older;
                this.seenTo ??= lastSeen(this.state.messages, this.unread) ?? Math.max(0, ...[...this.known.values()].map((m) => m.number));
                return this.change({ status: p.status, about: p.about, older, ready: true });
              }
              if (p.kind === "again") {
                this.known.clear();
                this.at = 0;
                return this.change({ ready: false });
              }
              this.at = p.at;
              this.take(p.messages);
              void this.pump();
            },
            stop,
            heard,
          ),
      },
      signal,
    );
  }
  end() {
    this.stop?.abort();
    this.stop = undefined;
  }
  private unread = 0;
  /** The number of the last message that was seen, for the line above the new ones. */
  get seenBefore() {
    return this.seenTo;
  }
  private take(messages: MessageInfo[]) {
    for (const m of messages) this.known.set(m.id, m);
    this.out = this.out.filter((o) => !this.known.has(o.id));
    this.change({}, true);
  }

  /** Loads what is before the first message. */
  older = () =>
    (this.loading ??= (async () => {
      const first = this.state.messages[0]?.number;
      if (!this.state.older || first === undefined) return;
      const p = await this.host.call("membrain.nora.messages", { before: first, most: PAGE });
      this.state = { ...this.state, older: p.older };
      this.take(p.messages.filter((m) => !this.known.has(m.id)));
    })()
      .catch(() => {})
      .finally(() => (this.loading = undefined)));
  /** Whether the message is there now, after loading what is needed. */
  async find(id: string): Promise<boolean> {
    for (let i = 0; i < 40 && !this.known.has(id) && this.state.older; i++) {
      const before = this.known.size;
      await this.older();
      if (this.known.size === before) break;
    }
    return this.known.has(id) && this.known.get(id)!.state !== "removed";
  }
  seen(number: number) {
    const before = this.seenTo ?? 0;
    if (number <= before || number === Number.MAX_SAFE_INTEGER) return;
    this.seenTo = number;
    this.host.call("membrain.nora.seen", { number }).catch(() => (this.seenTo = before));
  }

  // ---- writing ----

  write(change: Partial<Draft>) {
    this.change({ draft: { ...this.state.draft, ...change } });
  }
  /** Gives a problem that the user should hear of. */
  addImages(files: readonly File[]): string | undefined {
    const good = files.filter((f) => KINDS.includes(f.type) && f.size > 0 && f.size <= LARGEST_IMAGE);
    const room = MOST_IMAGES - this.state.draft.images.length;
    for (const f of good.slice(0, Math.max(0, room))) this.upload(f);
    if (good.length < files.length) return "Only PNG, JPEG, WebP and GIF images up to 20 MB can be sent.";
    return good.length > room ? `A message can have ${MOST_IMAGES} images.` : undefined;
  }
  private upload(f: File) {
    const id = newId<"Image">();
    const image: NewImage = { id, name: f.name || "Pasted image", kind: f.type, size: f.size, preview: URL.createObjectURL(f), progress: 0, arrived: false };
    this.previews.set(id, image.preview);
    this.write({ images: [...this.state.draft.images, image] });
    const change = (more: Partial<NewImage>) => this.write({ images: this.state.draft.images.map((i) => (i.id === id ? { ...i, ...more } : i)) });
    void (async () => {
      const to = (await this.host.call("membrain.image.add", { id, name: image.name, kind: f.type, size: f.size })) as UploadLink;
      await this.host.sendFile(to, f, (progress) => change({ progress }));
      await this.host.call("membrain.image.arrived", { id });
      change({ arrived: true, progress: 1 });
    })().catch((e) => change({ error: messageOf(e) }));
  }
  /** Begins to change a message that waits. */
  edit(m: Shown, text: string) {
    const d = this.state.draft;
    this.write({ text, mentions: m.names, editing: { id: m.id, kept: d.editing ? d.editing.kept : d.text, mentions: d.editing ? d.editing.mentions : d.mentions } });
  }
  leaveEdit() {
    const e = this.state.draft.editing;
    if (e) this.write({ text: e.kept, mentions: e.mentions, editing: undefined });
  }
  /** Sends what is written. False if there is nothing to send, or an image is still on its way. */
  send(): boolean {
    const { text, mentions, images, quote } = this.state.draft;
    const ready = images.filter((i) => !i.error);
    if ((!text.trim() && !ready.length) || ready.some((i) => !i.arrived)) return false;
    this.say(withIds(text.trim(), mentions), {
      images: ready.map((i) => ({ id: i.id, name: i.name })), quote, names: mentions.map((m) => ({ ...m, kind: "niri" as const })),
    });
    this.write(NO_DRAFT_WITHOUT_EDIT);
    return true;
  }
  say(text: string, more: { images?: ImageInfo[]; quote?: Quote; names?: MessageInfo["names"] } = {}) {
    this.out.push({
      id: newId<"Message">(), number: Number.MAX_SAFE_INTEGER, at: Date.now(), nora: false, text, names: more.names ?? [], state: "sending", images: more.images ?? [], buttons: [], question: null, answers: null, quote: more.quote ?? null,
      after: null, steps: false,
    });
    this.change({}, true);
    void this.pump();
  }
  /** One after the other, so their order stays. With the same id, one counts once, however often it is sent. */
  private async pump() {
    if (this.sending) return;
    this.sending = true;
    try {
      for (let m; (m = this.out.find((o) => o.state === "sending" && !this.sent.has(o.id))); ) {
        try {
          await this.host.call("membrain.nora.prompt", { id: m.id, text: m.text, images: m.images.map((i) => i.id), quote: m.quote?.id ?? null });
          this.sent.add(m.id);
        } catch (e) {
          // The next sign of life of the server tries it again.
          if (codeOf(e) === "offline") return void setTimeout(() => void this.pump(), 3_000);
          this.replace(m.id, { state: "refused", why: messageOf(e) });
        }
      }
    } finally {
      this.sending = false;
    }
  }
  private sent = new Set<string>();
  private replace(id: string, more: Partial<Shown>) {
    this.out = this.out.map((o) => (o.id === id ? { ...o, ...more } : o));
    this.change({}, true);
  }
  again(id: string) {
    this.replace(id, { state: "sending", why: undefined });
    void this.pump();
  }
  throwAway(id: string) {
    this.out = this.out.filter((o) => o.id !== id);
    this.change({}, true);
  }
}
const NO_DRAFT_WITHOUT_EDIT: Partial<Draft> = { ...NO_DRAFT, quote: undefined, editing: undefined };

/** One for each workspace, as long as the page is there. */
const all = new Map<string, Nora>();
export function noraOf(workspace: string, host: Host): Nora {
  const there = all.get(workspace) ?? new Nora(host);
  all.set(workspace, there);
  return there;
}
