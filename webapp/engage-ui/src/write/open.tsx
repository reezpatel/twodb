import { type Id, messageOf, newId, useToasts } from "@twodb/app-kit";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import type { AttachmentRow, DraftFileRow, DraftRow, MessageRow, Person, ThreadDetails } from "../api/engage.ts";
import { contentIds, escape, join, quote, textToHtml } from "../lib/draft-html.ts";
import { answerTo, nameOf, readMailto, sentTo, wholeName } from "../lib/people.ts";
import { useEngage } from "../parts/context.tsx";
import { hasText } from "../lib/begun.ts";
import type { DraftSaver } from "../lib/saver.ts";
import { ToldMap } from "../lib/told-map.ts";

/** A draft that is only here so far. */
export interface Fresh {
  draft: DraftRow;
  /** Files of the mail it is about; the server copies them. */
  copies: { of: AttachmentRow; inside: boolean }[];
  /** Files from outside that are attached once it is open. */
  attach?: File[];
  /** It was closed, but could not be saved. */
  unsaved?: { why: string };
  files?: DraftFileRow[];
  /** Goes on trying while it is closed, and is taken over when it is opened again. Two of them would work against each other. */
  saver?: DraftSaver;
}
/**
 * For each workspace, as long as the page is open. Not part of the screens, because these begin anew when other
 * spaces are chosen, and what could not be saved must not be lost then.
 */
const kept = new Map<string, ToldMap<string, Fresh>>();
/** The open draft, whether it has something that is only here. */
interface OpenDraft {
  current: () => boolean;
  save: () => Promise<void>;
  /** Missing if none is open, or if it cannot be changed. */
  attach?: (files: File[]) => void;
}
const openDraft: OpenDraft = { current: () => false, save: async () => {} };
/** Whether something that was written would be lost if the page went away now. */
export const hasUnsaved = () => hasText() || openDraft.current() || [...kept.values()].some((m) => [...m.values()].some((f) => f.unsaved));
/** Saves everything that can be saved, and waits for files on their way. What is left, `hasUnsaved` still says. */
export async function saveAll(): Promise<void> {
  const closed = [...kept.values()].flatMap((m) => [...m.values()].map((f) => f.saver?.flush()));
  await Promise.allSettled([openDraft.save(), ...closed]);
  for (let i = 0; i < 80 && openDraft.current(); i++) await new Promise((ok) => setTimeout(ok, 100));
}
interface Write {
  /** Opens a saved draft, or one from `fresh`. */
  open: (id: string) => void;
  close: () => void;
  write: (start?: { recipients?: Person[]; cc?: Person[]; bcc?: Person[]; subject?: string; text?: string; files?: File[] }) => void;
  answer: (kind: "one" | "all" | "forward", m: MessageRow, d: ThreadDetails) => Promise<void>;
  mailto: (link: string) => void;
  /** Into the open mail, or a new one. */
  drop: (files: File[]) => void;
  fresh: ToldMap<string, Fresh>;
  /** Set by the open draft: whether it has something that is only here. */
  busy: OpenDraft;
}
const Context = createContext<Write | null>(null);
export const useWrite = () => useContext(Context)!;

export function WriteProvider({ children }: { children: ReactNode }) {
  const { host, me, start, show, mine } = useEngage();
  const client = useQueryClient();
  const { toast } = useToasts();
  if (!kept.has(me.workspace)) kept.set(me.workspace, new ToldMap());
  const fresh = kept.get(me.workspace)!;
  useEffect(() => {
    // The browser then asks whether to leave.
    const leave = (e: BeforeUnloadEvent) => {
      if (hasUnsaved()) e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);

  const location = useLocation();
  const at = useRef(location);
  at.current = location;
  const navigate = useNavigate();
  const goTo = useCallback(
    (id: string | null) => {
      const { pathname, search } = at.current;
      const q = new URLSearchParams(search);
      if (id) q.set("write", id);
      else q.delete("write");
      void navigate(`${pathname}?${q}`, { replace: !id });
    },
    [navigate],
  );
  const open = useCallback((id: string) => goTo(id), [goTo]);
  const close = useCallback(() => goTo(null), [goTo]);

  const value = useMemo<Write>(() => {
    const blank = (): DraftRow | undefined => {
      const account = start.accounts.find((a) => a.id === start.preference?.default_account) ?? start.accounts[0];
      if (!account) return void toast("Add an account in the settings first.", { tone: "error" });
      return {
        id: newId(), owner_id: me.user, account_id: account.id, identity_id: null, about: null, kind: "new", recipients: [], cc: [], bcc: [], subject: "",
        html: join({ text: "", signature: account.signature, quote: "" }), state: "draft", send_at: null, problem: null, edited_at: 0,
      };
    };
    const begin = (draft: DraftRow, copies: Fresh["copies"] = [], attach?: File[]) => {
      fresh.set(draft.id, { draft, copies, attach });
      open(draft.id);
    };
    const write: Write["write"] = (s = {}) => {
      const d = blank();
      if (d) begin({ ...d, recipients: s.recipients ?? [], cc: s.cc ?? [], bcc: s.bcc ?? [], subject: s.subject ?? "", html: textToHtml(s.text ?? "") + d.html }, [], s.files);
    };
    return {
      fresh,
      busy: openDraft,
      open,
      close,
      write,
      mailto: (link) => write(readMailto(link)),
      drop: (files) => (openDraft.attach ? openDraft.attach(files) : write({ files })),
      async answer(kind, m, d) {
        const base = blank();
        if (!base) return;
        let body = d.bodies.find((b) => b.id === m.id);
        if (!body) {
          try {
            const all = await client.fetchQuery({ queryKey: ["all-texts", m.thread_id], queryFn: () => host.call("engage.thread.get", { id: m.thread_id as Id<"ThreadRow">, older_texts: true }) });
            body = all.bodies.find((b) => b.id === m.id);
          } catch (e) {
            return void toast(messageOf(e), { tone: "error" });
          }
        }
        const forward = kind === "forward";
        const line = (word: string, people: Person[]) => (people.length ? `<br>${word}: ${escape(people.map(wholeName).join(", "))}` : "");
        const head = forward
          ? `---------- Forwarded mail ----------<br>From: ${escape(wholeName(m.sender))}<br>Date: ${escape(show.full(m.at))}<br>Subject: ${escape(m.subject)}${line("To", m.recipients)}${line("Cc", m.cc)}`
          : `On ${escape(show.full(m.at))}, ${escape(nameOf(m.sender))} wrote:`;
        const text = quote(head, body, forward);
        const files = d.attachments.filter((a) => a.message_id === m.id);
        const ids = contentIds(text);
        const inside = (a: AttachmentRow) => !!a.content_id && ids.includes(a.content_id.replace(/^<|>$/g, ""));
        const identity = sentTo(m, start.identities);
        const account = start.accounts.find((a) => a.id === m.account_id);
        const word = forward ? "Fwd" : "Re";
        begin(
          {
            ...base,
            account_id: account?.id ?? base.account_id,
            identity_id: identity?.id ?? null,
            about: m.id,
            kind: forward ? "forward" : "reply",
            ...(forward ? {} : answerTo(m, kind === "all", mine)),
            subject: (forward ? /^\s*(fwd?|wg)\s*:/i : /^\s*(re|aw)\s*:/i).test(m.subject) ? m.subject : `${word}: ${m.subject}`,
            html: join({ text: "", signature: identity?.signature ?? account?.signature ?? "", quote: text }),
          },
          files.filter((a) => forward || inside(a)).map((a) => ({ of: a, inside: inside(a) })),
        );
      },
    };
  }, [host, me, start, show, mine, client, toast, fresh, open, close]);
  return <Context value={value}>{children}</Context>;
}
