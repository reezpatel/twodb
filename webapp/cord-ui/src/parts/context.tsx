import { isZone, localZone, messageOf, shows, useToasts, type Me, type Shows } from "@twodb/app-kit";
import type { NameTone } from "@twodb/blocks";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ChatInfo, MessageRow, PersonRow, PreferenceRow } from "../api/cord.ts";
import type { Host } from "../host.ts";
import { preferenceId } from "../lib/ids.ts";
import type { ChatId, State, Store } from "../lib/store.ts";
import { plain } from "../lib/text.ts";
import { seenText } from "./words.ts";

/** What never changes while the workspace is the same. */
export interface Cord {
  host: Host;
  store: Store;
  me: Me;
}
const Context = createContext<Cord | null>(null);
export const useCord = () => useContext(Context)!;
export const CordProvider = ({ value, children }: { value: Cord; children: ReactNode }) => <Context value={value}>{children}</Context>;

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
};
/** A part of what the store knows. It is drawn again only if this part, or an entry of this list, is another one. */
export function useStore<T>(select: (s: State) => T): T {
  const { store } = useCord();
  const last = useRef<{ state: State; select: unknown; value: T }>(undefined);
  const read = () => {
    const state = store.get();
    if (last.current?.state === state && last.current.select === select) return last.current.value;
    const next = select(state);
    const value = last.current && same(last.current.value, next) ? last.current.value : next;
    last.current = { state, select, value };
    return value;
  };
  return useSyncExternalStore(store.subscribe, read);
}

const TONES: NameTone[] = ["ion", "success", "warning", "danger", "ink"];
/** The same person always has the same color. */
export const toneOf = (id: string): NameTone => TONES[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length]!;

export interface People {
  all: Map<string, PersonRow>;
  /** The others who can be written to: people first, then agents. */
  others: PersonRow[];
  nameOf: (id: string) => string;
}
export function usePeople(): People {
  const { me } = useCord();
  const all = useStore((s) => s.people);
  return useMemo(() => {
    const others = [...all.values()].filter((p) => p.active && p.id !== me.user).sort((a, b) => a.kind.localeCompare(b.kind) * -1 || a.name.localeCompare(b.name));
    return { all, others, nameOf: (id) => all.get(id)?.name ?? "Somebody who left" };
  }, [all, me.user]);
}

/** What counts as long as somebody chose nothing. */
export function usePreference(): { preference: PreferenceRow | null; save: (part: Partial<PreferenceRow>) => void } {
  const { store, me } = useCord();
  const saved = useStore((s) => s.overview?.preference ?? null);
  const run = useRun();
  const save = useCallback(
    (part: Partial<PreferenceRow>) =>
      run(async () => {
        const usual: PreferenceRow = { id: await preferenceId(me.user), user_id: me.user, receipts: true, presence: true, preview: "all", quiet_from: null, quiet_to: null, time_zone: localZone() };
        await store.savePreference({ ...usual, ...store.get().overview?.preference, ...part });
      }),
    [store, me.user, run],
  );
  return { preference: saved, save };
}
export function useZone(): string {
  const wanted = useStore((s) => s.overview?.preference?.time_zone);
  return wanted && isZone(wanted) ? wanted : localZone();
}
export function useShows(): Shows & { zone: string } {
  const zone = useZone();
  return useMemo(() => ({ ...shows(zone), zone }), [zone]);
}

/** Does something and shows a message if it did not work. */
export function useRun() {
  const { toast } = useToasts();
  const say = useRef(toast);
  say.current = toast;
  return useCallback((work: () => Promise<unknown>, done?: string) => {
    void work().then(
      () => void (done && say.current(done)),
      (e) => void say.current(messageOf(e), { tone: "error" }),
    );
  }, []);
}

export interface Shown {
  title: string;
  /** The other one of a direct chat. */
  other?: PersonRow;
  picture: { table: string; key: string; file: string } | null;
}
/** How a chat is called for this user, and its picture. */
export function describe(c: ChatInfo, me: string, people: Map<string, PersonRow>): Shown {
  if (c.chat.kind === "direct") {
    const id = c.chat.one === me ? c.chat.two! : c.chat.one!;
    const other = people.get(id);
    return { title: other?.name ?? "Somebody who left", other, picture: other?.picture ? { table: "cord__person", key: other.id, file: other.picture } : null };
  }
  return { title: c.chat.title, picture: c.chat.picture ? { table: "cord__chat", key: c.chat.id, file: c.chat.picture } : null };
}
export function useChat(id: ChatId | undefined): ChatInfo | undefined {
  const { store } = useCord();
  // Both, as what is shown depends on changes that are on their way.
  const [info] = useStore((s) => [id ? s.chats.get(id) : undefined, s.changes] as const);
  return info && store.shownChat(info);
}
export const isMuted = (c: ChatInfo, now = Date.now()) => (c.mine?.muted_until ?? 0) > now;
/** Whether the user may write here, and if not, why. */
export function mayWrite(c: ChatInfo, me: string, people: Map<string, PersonRow>): string | undefined {
  const mine = c.members.find((m) => m.user_id === me);
  if (c.chat.who_writes === "admins" && !mine?.admin) return "Only the admins write in this group.";
  const other = c.chat.kind === "direct" ? c.members.find((m) => m.user_id !== me) : undefined;
  if (c.chat.kind === "direct" && (!other || !people.get(other.user_id)?.active)) return "This person is not in the workspace any more.";
  return undefined;
}

/** A message in one line, as in the list of chats. */
export function oneLine(m: Pick<MessageRow, "kind" | "text" | "deleted_at">, nameOf: (id: string) => string, files: { kind: string; name: string }[] = []): string {
  if (m.deleted_at) return "Deleted message";
  const text = plain(m.text, nameOf);
  if (m.kind === "voice") return "🎤 Voice message";
  if (m.kind === "call") return "📞 Call";
  const [first] = files;
  const what = first && (first.kind.startsWith("image/") ? "📷" : first.kind.startsWith("video/") ? "🎬" : "📎");
  const kind = first?.kind.startsWith("image/") ? "Picture" : first?.kind.startsWith("video/") ? "Video" : first?.name;
  return what ? `${what} ${text || (files.length > 1 ? `${files.length} files` : kind)}` : text;
}

/** Draws again after a while, for what depends on the time. */
export function useTick(ms: number, on = true) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}
/** `online`, or when somebody was there last. */
export function seenLine(p: { online: boolean; lastSeen: number | null } | undefined, show: Shows): string | undefined {
  return p?.online ? "online" : p?.lastSeen ? seenText(p.lastSeen, show) : undefined;
}
