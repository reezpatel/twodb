import { Button, MentionArea, Stack } from "@twodb/blocks";
import { useState } from "react";
import { namesOf, withIds, withNames } from "../lib/mentions.ts";
import { begun } from "../lib/unsaved.ts";
import { useTacktick } from "./context.tsx";

export interface WriterProps {
  /** What was begun under this name is still there when the ticket is opened again. */
  id: string;
  label: string;
  placeholder?: string;
  start?: string;
  submit: string;
  busy?: boolean;
  autoFocus?: boolean;
  /** For one that can be empty, such as a description. */
  mayBeEmpty?: boolean;
  onSave: (text: string) => Promise<boolean>;
  onCancel?: () => void;
}
/** Text with Markdown and `@` for people. */
export function Writer({ id, label, placeholder, start = "", submit, busy, autoFocus, mayBeEmpty, onSave, onCancel }: WriterProps) {
  const { people } = useTacktick();
  const [text, setText] = useState(() => begun.get(id) || withNames(start, people));
  const [saving, setSaving] = useState(false);
  const write = (next: string) => {
    setText(next);
    begun.set(id, next === withNames(start, people) ? "" : next);
  };
  const ready = !busy && !saving && (mayBeEmpty || !!text.trim());
  const save = async () => {
    if (!ready) return;
    setSaving(true);
    const ok = await onSave(withIds(text.trim(), people));
    setSaving(false);
    if (!ok) return;
    begun.set(id, "");
    setText("");
  };
  return (
    <Stack gap="sm">
      <MentionArea label={label} placeholder={placeholder} value={text} onChange={write} names={[...namesOf(people.filter((p) => !p.disabled)).values()]} onSubmit={() => void save()} height={start || mayBeEmpty ? "md" : "sm"} autoFocus={autoFocus} />
      {text.trim() || onCancel ? (
        <Stack direction="row" gap="sm" justify="end">
          {onCancel ? (
            <Button
              variant="ghost"
              onClick={() => {
                begun.set(id, "");
                onCancel();
              }}
            >
              Cancel
            </Button>
          ) : null}
          <Button disabled={!ready} loading={saving} onClick={() => void save()}>
            {submit}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}
