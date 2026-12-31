import { Mic, Smile } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { ChatComposer, Checkbox, EmojiPicker, IconButton, Label, Popover, PopoverContent, PopoverTrigger, Stack, Text, VoiceRecording } from "../../src";
import { QUICK } from "./Message";
import { loudness, ME, pictures } from "./mock";
import { nameOf, oneLine, youOr } from "./show";
import { useCord, useDraft, withIds, withNames } from "./store";
import type { Attachment, Chat, Message } from "./types";

let count = 0;
export const asAttachments = (list: File[]): Attachment[] =>
  list.map((f) => ({ id: `file-${++count}`, name: f.name, kind: f.type || "application/octet-stream", size: f.size, ...(f.type.startsWith("image/") && { src: URL.createObjectURL(f) }) }));

/** Where messages are written. What was begun stays, also in another chat. */
export function Composer({ chat, thread, field, onSent }: { chat: Chat; thread?: string; field: RefObject<HTMLTextAreaElement | null>; onSent: () => void }) {
  const { draft: save, send, change, query, setQuery, offline } = useCord();
  const key = thread ? `${chat.id}/${thread}` : chat.id;
  const draft = useDraft(key);
  const [emoji, setEmoji] = useState(false);
  const [millis, setMillis] = useState(0);
  // Belongs to the chat, not to the thread beside it, unless only the thread was asked for.
  const [spot, setSpot] = useState<"voice" | null>(null);
  const compose = thread ? spot : (query.get("compose") ?? spot);
  const recording = compose === "voice";
  const stopRecording = () => {
    setSpot(null);
    if (query.get("compose")) setQuery({ compose: null });
  };

  const own = (m: Message) => m.by === ME && !!m.text && !m.deleted && m.thread === thread;
  const edit = (m: Message | undefined) => m && save(key, { editing: m.id, kept: draft.editing ? draft.kept : draft.text, text: withNames(m.text!), quote: undefined });
  // What a screen of the particle begins with.
  useEffect(() => {
    if (compose === "quote") save(key, { quote: chat.messages.findLast((m) => m.by !== ME && !m.thread && m.text)?.id, text: "On it.", files: [], editing: undefined });
    else if (compose === "edit") edit(chat.messages.findLast((m) => own(m) && m.text!.length > 4));
    else if (compose === "files") save(key, { files: [pictures.dawn, { id: "contract", name: "Printer contract.pdf", kind: "application/pdf", size: 820_000 }], text: "", quote: undefined, editing: undefined });
    else if (compose === "emoji") setEmoji(true);
  }, [compose, key]); // eslint-disable-line react-hooks/exhaustive-deps -- only when another screen is chosen
  useEffect(() => {
    if (!recording) return;
    setMillis(6200);
    const t = window.setInterval(() => setMillis((n) => n + 100), 100);
    return () => window.clearInterval(t);
  }, [recording]);

  const post = (part: Partial<Message>) => {
    send(chat.id, { quote: draft.quote, thread, also: thread ? draft.also : undefined, ...part }, offline);
    onSent();
  };
  if (recording)
    return (
      <ChatComposer
        label="Recording"
        value=""
        onChange={() => {}}
        onSend={() => {}}
        bare={
          <VoiceRecording
            millis={millis}
            loudness={[...loudness, ...loudness]}
            onCancel={stopRecording}
            onSend={() => {
              post({ kind: "voice", millis });
              stopRecording();
            }}
          />
        }
      />
    );

  const ready = !!draft.text.trim() || (!draft.editing && draft.files.length > 0);
  const stopEditing = () => save(key, { editing: undefined, text: draft.kept ?? "", kept: undefined });
  const submit = () => {
    if (!ready) return;
    const text = withIds(draft.text.trim());
    if (draft.editing) {
      change(chat.id, draft.editing, () => ({ text, edited: true }));
      stopEditing();
    } else {
      post({ text, files: draft.files });
      save(key, { text: "", files: [], quote: undefined });
    }
    if (query.get("compose")) setQuery({ compose: null });
    field.current?.focus();
  };
  const about = chat.messages.find((m) => m.id === (draft.editing ?? draft.quote));
  const forget = () => (draft.editing ? stopEditing() : save(key, { quote: undefined }));
  const addFiles = (list: File[]) => save(key, { files: [...draft.files, ...asAttachments(list)] });
  return (
    <ChatComposer
      inputRef={field}
      label={thread ? "Reply in this thread" : "Write a message"}
      placeholder={draft.editing ? "Change the message" : thread ? "Reply…" : "Message"}
      value={draft.text}
      onChange={(text) => save(key, { text })}
      onSend={submit}
      editing={!!draft.editing}
      names={[...chat.members.filter((m) => m !== ME).map(nameOf), ...(chat.kind === "group" ? ["all"] : [])]}
      onRecall={draft.files.length || draft.editing ? undefined : () => edit(chat.messages.findLast(own))}
      quote={about ? { name: draft.editing ? "Changing your message" : youOr(about.by), text: oneLine(about), cancelLabel: draft.editing ? "Stop changing" : "Without the quote" } : undefined}
      onCancelQuote={forget}
      files={draft.files.map((f) => ({ id: f.id, name: f.name, type: f.kind, size: f.size, picture: f.src }))}
      onFiles={draft.editing ? undefined : addFiles}
      onRemoveFile={(id) => save(key, { files: draft.files.filter((x) => x.id !== id) })}
      start={
        <Popover open={emoji} onOpenChange={setEmoji}>
          <PopoverTrigger asChild><IconButton label="Emoji"><Smile /></IconButton></PopoverTrigger>
          <PopoverContent size="auto" padding="none" side="top" aria-label="Emoji" collisionPadding={8}>
            <EmojiPicker recent={QUICK} onPick={(e) => (save(key, { text: draft.text + e }), setEmoji(false))} />
          </PopoverContent>
        </Popover>
      }
      idleAction={<IconButton label="Record a voice message" onClick={() => setSpot("voice")}><Mic /></IconButton>}
      below={
        thread && !draft.editing ? (
          <Stack direction="row" gap="sm" align="center">
            <Checkbox id="also" checked={!!draft.also} onCheckedChange={(on) => save(key, { also: on === true })} />
            <Label htmlFor="also"><Text as="span" variant="caption">Also send to the chat</Text></Label>
          </Stack>
        ) : undefined
      }
    />
  );
}
