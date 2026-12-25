import { useToasts } from "@twodb/app-kit";
import { Checkbox, EmojiPicker, FileCard, FilePicker, IconButton, Label, MessageInput, Popover, PopoverContent, PopoverTrigger, QuoteBox, Stack, Text, VoiceRecording } from "@twodb/blocks";
import { Check, Mic, Paperclip, Send, Smile, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { ChatInfo } from "../api/cord.ts";
import { keyOf, NO_DRAFT, shownMessages, type Place } from "../lib/store.ts";
import { namesOf, withIds, withNames } from "../lib/text.ts";
import { oneLine, toneOf, useCord, usePeople, useRun, useStore } from "../parts/context.tsx";
import { LARGEST, MOST_FILES, newFile } from "../parts/files.ts";
import { useRecorder } from "../parts/record.ts";
import { recentEmoji, usedEmoji } from "./actions.tsx";

/** Files are looked into before they are shown. */
export function useAddFiles(place: Place) {
  const { store } = useCord();
  const { toast } = useToasts();
  const key = keyOf(place);
  return useCallback(
    async (files: File[]) => {
      const room = MOST_FILES - store.draft(key).files.length;
      const good = files.filter((f) => f.size > 0 && f.size <= LARGEST);
      if (good.length < files.length) toast("A file can have up to 100 MB, and cannot be empty.", { tone: "error" });
      if (good.length > room) toast(`A message can have up to ${MOST_FILES} files.`, { tone: "error" });
      const news = await Promise.all(good.slice(0, Math.max(0, room)).map(newFile));
      if (news.length) store.setDraft(key, { files: [...store.draft(key).files, ...news].slice(0, MOST_FILES) });
    },
    [store, key, toast],
  );
}

/** Where messages are written. What was begun stays while the page is open, also in another chat. */
export function Composer({ place, chat, field, onSent }: { place: Place; chat: ChatInfo; field: RefObject<HTMLTextAreaElement | null>; onSent: () => void }) {
  const { store, me } = useCord();
  const { toast } = useToasts();
  const run = useRun();
  const { all, nameOf } = usePeople();
  const key = keyOf(place);
  const draft = useStore((s) => s.drafts.get(key) ?? NO_DRAFT);
  const recorder = useRecorder();
  const [emoji, setEmoji] = useState(false);
  const [busy, setBusy] = useState(false);
  const addFiles = useAddFiles(place);

  const others = chat.members.filter((m) => m.user_id !== me.user);
  const everybody = chat.chat.kind === "group" && (chat.members.length <= 20 || !!chat.members.find((m) => m.user_id === me.user)?.admin);
  const people = useMemo(() => others.map((m) => ({ id: m.user_id, name: nameOf(m.user_id) })), [others.map((m) => m.user_id).join(), all]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => [...namesOf(people).values(), ...(everybody ? ["all"] : [])], [people, everybody]);
  const mouse = useMemo(() => window.matchMedia("(hover: hover)").matches, []);
  useEffect(() => {
    if (mouse) field.current?.focus();
  }, [key, mouse, field]);

  const change = (text: string) => {
    store.setDraft(key, { text });
    if (text && !draft.editing) store.typing(place);
  };
  const stopEditing = () => store.setDraft(key, { editing: null, text: draft.kept, kept: "" });
  const ready = !!draft.text.trim() || (!draft.editing && draft.files.length > 0);
  const send = () => {
    const { editing, files, quote, also } = store.draft(key);
    const text = withIds(store.draft(key).text.trim(), people, everybody);
    if (editing) {
      if (!text && !editing.attachments.length) return;
      stopEditing();
      if (text !== editing.message.text) run(() => store.edit(editing, text));
    } else {
      if (!text && !files.length) return;
      store.setDraft(key, { ...NO_DRAFT, also });
      store.send(place, { text, files, quote, also });
      onSent();
    }
    field.current?.focus();
  };
  const editLast = () => {
    const last = shownMessages(store.get(), place).findLast((m) => m.message.sender_id === me.user && m.message.kind === "text" && m.message.number !== null && !m.message.deleted_at);
    if (last) store.setDraft(key, { editing: last, kept: draft.text, text: withNames(last.message.text, people), quote: null });
  };
  const insert = (e: string) => {
    const f = field.current;
    const [from, to] = f ? [f.selectionStart, f.selectionEnd] : [draft.text.length, draft.text.length];
    usedEmoji(e);
    store.setDraft(key, { text: draft.text.slice(0, from) + e + draft.text.slice(to) });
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
    store.send(place, { text: "", files: [file], voice: true, quote: store.draft(key).quote, also: store.draft(key).also });
    store.setDraft(key, { quote: null });
    onSent();
  };

  if (recorder.now || busy) return <MessageInput bare={<VoiceRecording millis={recorder.now?.millis ?? 0} loudness={recorder.now?.loudness ?? []} busy={busy} onCancel={recorder.cancel} onSend={() => void sendVoice()} />} />;
  const about = draft.editing ?? draft.quote;
  return (
    <MessageInput
      inputRef={field}
      label={place.thread ? "Reply in this thread" : "Write a message"}
      placeholder={draft.editing ? "Change the message" : place.thread ? "Reply…" : "Message"}
      value={draft.text}
      onChange={change}
      names={names}
      onSend={send}
      onEditLast={draft.files.length || draft.editing ? undefined : editLast}
      onEscape={() => {
        if (draft.editing) stopEditing();
        else if (draft.quote) store.setDraft(key, { quote: null });
        else return false;
        return true;
      }}
      onFiles={draft.editing ? undefined : (f) => void addFiles(f)}
      above={
        about || draft.files.length ? (
          <>
            {about ? (
              <QuoteBox
                name={draft.editing ? "Changing your message" : about.message.sender_id === me.user ? "You" : nameOf(about.message.sender_id)}
                tone={draft.editing ? "ink" : toneOf(about.message.sender_id)}
                action={
                  <IconButton label={draft.editing ? "Stop changing" : "Without the quote"} size="lg" onClick={() => (draft.editing ? stopEditing() : store.setDraft(key, { quote: null }))}>
                    <X />
                  </IconButton>
                }
              >
                {oneLine(about.message, nameOf, about.attachments)}
              </QuoteBox>
            ) : null}
            {draft.files.length ? (
              <Stack direction="row" gap="sm" wrap>
                {draft.files.map((f) => (
                  <FileCard
                    key={f.id}
                    name={f.name}
                    kind={f.kind}
                    size={f.data.size}
                    picture={f.kind.startsWith("image/") ? f.local : undefined}
                    actions={
                      <IconButton label={`Remove ${f.name}`} onClick={() => store.setDraft(key, { files: store.draft(key).files.filter((x) => x.id !== f.id) })}>
                        <X />
                      </IconButton>
                    }
                  />
                ))}
              </Stack>
            ) : null}
          </>
        ) : undefined
      }
      start={
        <>
          <Popover open={emoji} onOpenChange={setEmoji}>
            <PopoverTrigger asChild>
              <IconButton label="Emoji" size="lg">
                <Smile />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent size="auto" padding="none" side="top" aria-label="Emoji" collisionPadding={8} onCloseAutoFocus={(e) => e.preventDefault()}>
              <EmojiPicker recent={recentEmoji()} onPick={insert} />
            </PopoverContent>
          </Popover>
          {draft.editing ? null : (
            <FilePicker onFiles={(f) => void addFiles(f)}>
              {(open) => (
                <IconButton label="Attach files" size="lg" onClick={open}>
                  <Paperclip />
                </IconButton>
              )}
            </FilePicker>
          )}
        </>
      }
      end={
        ready || draft.editing ? (
          <IconButton label={draft.editing ? "Save" : "Send"} size="lg" variant="solid" shape="circle" disabled={!ready} onClick={send}>
            {draft.editing ? <Check /> : <Send />}
          </IconButton>
        ) : (
          <IconButton label="Record a voice message" size="lg" onClick={record}>
            <Mic />
          </IconButton>
        )
      }
      below={
        place.thread && !draft.editing ? (
          <Stack direction="row" gap="sm" align="center">
            <Checkbox id={`also-${key}`} checked={draft.also} onCheckedChange={(on) => store.setDraft(key, { also: on === true })} />
            <Label htmlFor={`also-${key}`}>
              <Text as="span" variant="caption">Also send to the chat</Text>
            </Label>
          </Stack>
        ) : undefined
      }
    />
  );
}
