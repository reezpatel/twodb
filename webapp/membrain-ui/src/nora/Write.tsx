import { Ask, draftOf, typing, watchDrafts, type Draft as Filled, type ChatHost } from "@twodb/agent-chat";
import { messageOf, useSettled, useToasts } from "@twodb/app-kit";
import { Composer, FileCard, FilePicker, IconButton, QuoteBox, Stack, type ComposerOffer } from "@twodb/blocks";
import { ArrowUp, LayoutDashboard, MessageSquareText, Paperclip, Square, User, UsersRound, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react";
import type { Reference } from "../api/membrain.ts";
import { KINDS, type Shown } from "../lib/nora.ts";
import { nameFor, withIds } from "../lib/text.ts";
import { useMembrain, useNora } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { isSimple } from "./Message.tsx";

const ICONS = { person: <User />, niri: <UsersRound />, surface: <LayoutDashboard /> };
type Offer = ComposerOffer & { pick: () => void };

export function Write({ field, question, onSent }: { field: RefObject<HTMLTextAreaElement | null>; /** The message with an open question. */ question?: Shown; onSent: () => void }) {
  const { nora } = useMembrain();
  const host = useHost();
  const { toast } = useToasts();
  const { text, mentions, images, quote, editing } = useNora((s) => s.draft);
  const working = useNora((s) => s.status) === "working";
  const [cursor, setCursor] = useState(text.length);
  const [closed, setClosed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const filled = useSyncExternalStore(watchDrafts, () => draftOf("nora"));
  const fail = (e: unknown) => toast(messageOf(e), { tone: "error" });

  const now = typing(text, cursor);
  const word = now && `${now.sign}${now.from} ${now.text}` !== closed ? now : undefined;
  const settings = useRead("settings", "membrain.settings.get", {}, text.startsWith("/"));
  const found = useFound(word?.sign === "@" ? word.text : undefined);
  const put = (from: number, instead: string, more = {}) => {
    const at = from + instead.length;
    nora.write({ text: text.slice(0, from) + instead + text.slice(cursor), ...more });
    setCursor(at);
    requestAnimationFrame(() => field.current?.setSelectionRange(at, at));
  };
  const list: Offer[] = [];
  if (word?.sign === "/") {
    const typed = word.text.toLowerCase();
    for (const p of settings.data?.prompts ?? []) if (p.name.toLowerCase().includes(typed)) list.push({ id: p.id, name: `/${p.name}`, description: p.description, icon: <MessageSquareText />, pick: () => put(0, `/${p.name} `) });
  } else if (word?.sign === "@") {
    for (const r of found) {
      const name = nameFor(r, mentions);
      list.push({ id: r.id, name: r.name, badge: { person: undefined, niri: "Niri", surface: "Glance" }[r.kind], icon: ICONS[r.kind], pick: () => put(word.from, `@${name} `, { mentions: [...mentions.filter((m) => m.id !== r.id), { id: r.id, name }] }) });
    }
  }

  const card = question?.question ?? undefined;
  /** One question without images can be answered by just writing. */
  const answers = card && isSimple(card) && card.fields[0]!.kind !== "yes_no" && !editing && !images.length ? question : undefined;
  const send = async () => {
    if (busy) return;
    if (editing) {
      const next = withIds(text.trim(), mentions);
      if (!next) return;
      setBusy(true);
      await host.call("membrain.nora.change_message", { id: editing.id, text: next }).then(() => nora.leaveEdit(), fail);
      return setBusy(false);
    }
    if (answers) {
      if (!text.trim()) return;
      setBusy(true);
      await host.call("membrain.nora.answer", { message: answers.id, answers: [{ field: answers.question!.fields[0]!.id, chosen: [], own: text.trim() }] }).then(() => nora.write({ text: "", mentions: [], quote: undefined }), fail);
      return setBusy(false);
    }
    if (nora.send()) onSent();
  };
  const stop = () => void host.call("membrain.nora.stop", {}).catch(fail);
  const add = (files: File[]) => {
    const problem = nora.addImages(files);
    if (problem) toast(problem, { tone: "error" });
  };
  const askHost = useMemo<ChatHost | undefined>(
    () => (question ? ({ answer: (_, all) => host.call("membrain.nora.answer", { message: question.id, answers: all }), openPage: host.openPage } as Pick<ChatHost, "answer" | "openPage"> as ChatHost) : undefined),
    [host, question?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (card && !isSimple(card) && askHost) return <Ask key={question!.id} chat="nora" card={card} host={askHost} draft={filled as Filled} onStop={stop} />;

  const sends = !!text.trim() || images.some((i) => !i.error);
  const ready = sends && images.every((i) => i.arrived || i.error);
  return (
    <Composer
      layout="line"
      inputRef={field}
      label="Message to Nora"
      placeholder={answers ? "Choose above, or write another answer" : "Message"}
      value={text}
      onChange={(t, at) => {
        nora.write({ text: t });
        setCursor(at);
        setClosed(undefined);
      }}
      onCursor={(at) => { if (at !== null) setCursor(at); }}
      onSend={() => void send()}
      onEscape={editing ? () => nora.leaveEdit() : quote ? () => nora.write({ quote: undefined }) : undefined}
      onFiles={add}
      suggestions={list}
      suggestionsLabel={word?.sign === "/" ? "Prompts" : "People, Niris and surfaces"}
      onPick={(o) => (o as Offer).pick()}
      onCloseSuggestions={() => word && setClosed(`${word.sign}${word.from} ${word.text}`)}
      above={
        editing || quote || images.length ? (
          <>
            {editing ? (
              <QuoteBox name="Change the message" action={<Leave label="Do not change it" onClick={() => nora.leaveEdit()} />}>
                It waits until Nora is done
              </QuoteBox>
            ) : quote ? (
              <QuoteBox name={quote.nora ? "Nora" : "You"} action={<Leave label="Do not reply to this" onClick={() => nora.write({ quote: undefined })} />}>
                {quote.text}
              </QuoteBox>
            ) : null}
            {images.length ? (
              <Stack direction="row" gap="sm" wrap>
                {images.map((i) => (
                  <FileCard key={i.id} name={i.name} kind={i.kind} size={i.size} picture={i.preview} progress={i.arrived ? undefined : i.progress} error={i.error} actions={<Leave label={`Remove ${i.name}`} onClick={() => nora.write({ images: nora.now().draft.images.filter((x) => x.id !== i.id) })} />} />
                ))}
              </Stack>
            ) : null}
          </>
        ) : undefined
      }
      start={
        editing ? null : (
          <FilePicker onFiles={add} accept={KINDS.join(",")}>
            {(open) => (
              <IconButton label="Add images" size="lg" onClick={open}>
                <Paperclip />
              </IconButton>
            )}
          </FilePicker>
        )
      }
      end={
        working && !sends ? (
          <IconButton label="Stop Nora" size="lg" shape="circle" variant="outline" onClick={stop}>
            <Square />
          </IconButton>
        ) : (
          <IconButton label={editing ? "Save" : "Send"} size="lg" shape="circle" variant="solid" disabled={!ready || busy} onClick={() => void send()}>
            <ArrowUp />
          </IconButton>
        )
      }
    />
  );
}
const Leave = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <X />
  </IconButton>
);

function useFound(typed: string | undefined): Reference[] {
  const host = useHost();
  const text = useSettled(typed, 120);
  const [found, setFound] = useState<Reference[]>([]);
  useEffect(() => {
    if (text === undefined) return setFound([]);
    let gone = false;
    host.call("membrain.references.find", { text }).then((f) => gone || setFound(f), () => {});
    return () => void (gone = true);
  }, [host, text]);
  return typed === undefined ? [] : found;
}
