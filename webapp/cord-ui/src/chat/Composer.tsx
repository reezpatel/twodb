import { useToasts } from "@twodb/app-kit";
import { ChatComposer, EmojiPicker, IconButton, Popover, PopoverContent, PopoverTrigger, VoiceRecording } from "@twodb/blocks";
import { Mic, Smile } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { ChatInfo } from "../api/cord.ts";
import { NO_DRAFT, shownMessages, type ChatId } from "../lib/store.ts";
import { namesOf, withIds, withNames } from "../lib/text.ts";
import { oneLine, useCord, usePeople, useRun, useStore } from "../parts/context.tsx";
import { LARGEST, MOST_FILES, newFile } from "../parts/files.ts";
import { useRecorder } from "../parts/record.ts";
import { recentEmoji, usedEmoji } from "./actions.tsx";

/** Files are looked into before they are shown. */
export function useAddFiles(chat: ChatId) {
  const { store } = useCord();
  const { toast } = useToasts();
  return useCallback(
    async (files: File[]) => {
      const room = MOST_FILES - store.draft(chat).files.length;
      const good = files.filter((f) => f.size > 0 && f.size <= LARGEST);
      if (good.length < files.length) toast("A file can have up to 100 MB, and cannot be empty.", { tone: "error" });
      if (good.length > room) toast(`A message can have up to ${MOST_FILES} files.`, { tone: "error" });
      const news = await Promise.all(good.slice(0, Math.max(0, room)).map(newFile));
      if (news.length) store.setDraft(chat, { files: [...store.draft(chat).files, ...news].slice(0, MOST_FILES) });
    },
    [store, chat, toast],
  );
}

/** Where messages are written. What was begun stays while the page is open, also in another chat. */
export function Composer({ chat, field, onSent }: { chat: ChatInfo; field: RefObject<HTMLTextAreaElement | null>; onSent: () => void }) {
  const { store, me } = useCord();
  const { toast } = useToasts();
  const run = useRun();
  const { all, nameOf } = usePeople();
  const id = chat.chat.id;
  const draft = useStore((s) => s.drafts.get(id) ?? NO_DRAFT);
  const recorder = useRecorder();
  const [emoji, setEmoji] = useState(false);
  const [busy, setBusy] = useState(false);
  const addFiles = useAddFiles(id);

  const others = chat.members.filter((m) => m.user_id !== me.user);
  const everybody = chat.chat.kind === "group" && (chat.members.length <= 20 || !!chat.members.find((m) => m.user_id === me.user)?.admin);
  const people = useMemo(() => others.map((m) => ({ id: m.user_id, name: nameOf(m.user_id) })), [others.map((m) => m.user_id).join(), all]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => [...namesOf(people).values(), ...(everybody ? ["all"] : [])], [people, everybody]);
  const mouse = useMemo(() => window.matchMedia("(hover: hover)").matches, []);
  useEffect(() => {
    if (mouse) field.current?.focus();
  }, [id, mouse, field]);

  const change = (text: string) => {
    store.setDraft(id, { text });
    if (text && !draft.editing) store.typing(id);
  };
  const stopEditing = () => store.setDraft(id, { editing: null, text: draft.kept, kept: "" });
  const ready = !!draft.text.trim() || (draft.editing ? draft.editing.attachments.length > 0 : draft.files.length > 0);
  const send = () => {
    const { editing, files, quote } = store.draft(id);
    const text = withIds(store.draft(id).text.trim(), people, everybody);
    if (editing) {
      if (!text && !editing.attachments.length) return;
      stopEditing();
      if (text !== editing.message.text) run(() => store.edit(editing, text));
    } else {
      if (!text && !files.length) return;
      store.setDraft(id, NO_DRAFT);
      store.send(id, { text, files, quote });
      onSent();
    }
    field.current?.focus();
  };
  const editLast = () => {
    const last = shownMessages(store.get(), id).findLast((m) => m.message.sender_id === me.user && m.message.kind === "text" && m.message.number !== null && !m.message.deleted_at);
    if (last) store.setDraft(id, { editing: last, kept: draft.text, text: withNames(last.message.text, people), quote: null });
  };
  const insert = (e: string) => {
    const f = field.current;
    const [from, to] = f ? [f.selectionStart, f.selectionEnd] : [draft.text.length, draft.text.length];
    usedEmoji(e);
    store.setDraft(id, { text: draft.text.slice(0, from) + e + draft.text.slice(to) });
    setEmoji(false);
    requestAnimationFrame(() => (f?.focus(), f?.setSelectionRange(from + e.length, from + e.length)));
  };
  const record = () =>
    void recorder.start().catch(() => toast("The microphone cannot be used. Allow it in the settings of the browser.", { tone: "error" }));
  const sendVoice = async () => {
    setBusy(true);
    const file = await recorder.finish();
    setBusy(false);
    if (!file) return void toast("The recording was too short.", { tone: "error" });
    store.send(id, { text: "", files: [file], voice: true, quote: store.draft(id).quote });
    store.setDraft(id, { quote: null });
    onSent();
  };

  if (recorder.now || busy) {
    return (
      <ChatComposer
        label="Recording"
        value=""
        onChange={() => {}}
        onSend={() => {}}
        bare={<VoiceRecording millis={recorder.now?.millis ?? 0} loudness={recorder.now?.loudness ?? []} busy={busy} onCancel={recorder.cancel} onSend={() => void sendVoice()} />}
      />
    );
  }
  const about = draft.editing ?? draft.quote;
  return (
    <ChatComposer
      inputRef={field}
      label="Write a message"
      placeholder={draft.editing ? "Change the message" : "Message"}
      value={draft.text}
      onChange={change}
      onSend={send}
      editing={!!draft.editing}
      canSend={ready}
      names={names}
      onRecall={draft.files.length || draft.editing ? undefined : editLast}
      quote={
        about
          ? {
              name: draft.editing ? "Changing your message" : about.message.sender_id === me.user ? "You" : nameOf(about.message.sender_id),
              text: oneLine(about.message, nameOf, about.attachments),
              cancelLabel: draft.editing ? "Stop changing" : "Without the quote",
            }
          : undefined
      }
      onCancelQuote={() => (draft.editing ? stopEditing() : store.setDraft(id, { quote: null }))}
      files={draft.files.map((f) => ({ id: f.id, name: f.name, type: f.kind, size: f.data.size, picture: f.kind.startsWith("image/") ? f.local : undefined }))}
      onFiles={draft.editing ? undefined : (f) => void addFiles(f)}
      onRemoveFile={(fileId) => store.setDraft(id, { files: store.draft(id).files.filter((x) => x.id !== fileId) })}
      start={
        <Popover open={emoji} onOpenChange={setEmoji}>
          <PopoverTrigger asChild>
            <IconButton label="Emoji">
              <Smile />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent size="auto" padding="none" side="top" aria-label="Emoji" collisionPadding={8} onCloseAutoFocus={(e) => e.preventDefault()}>
            <EmojiPicker recent={recentEmoji()} onPick={insert} />
          </PopoverContent>
        </Popover>
      }
      idleAction={
        <IconButton label="Record a voice message" onClick={record}>
          <Mic />
        </IconButton>
      }
    />
  );
}
