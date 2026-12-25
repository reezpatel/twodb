import { Input, Text, Textarea } from "@twodb/blocks";
import { useEffect, useState, type KeyboardEvent } from "react";

/** What was saved is shown until the new value comes back, or for a while if it does not. */
export function useSaved<T>(value: T): [T, (saved: T) => void] {
  const [saved, setSaved] = useState<{ value: T }>();
  useEffect(() => setSaved(undefined), [value]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(undefined), 4000);
    return () => clearTimeout(timer);
  }, [saved]);
  return [saved ? saved.value : value, (value) => setSaved({ value })];
}

/** A text that is saved when the field is left, or with Enter. Escape takes it back. */
export function EditLine({ label, value, onSave, max, required, lines, placeholder }: { label: string; value: string; onSave: (text: string) => void; max: number; required?: boolean; /** Enter begins a line. */ lines?: boolean; placeholder?: string }) {
  const [text, setText] = useState<string>();
  const [now, setSaved] = useSaved(value);
  const wrong = required && text !== undefined && !text.trim();
  const save = () => {
    const next = text?.trim();
    if (next !== undefined && next !== now && !wrong) (setSaved(next), onSave(next));
    setText(undefined);
  };
  const field = {
    "aria-label": label,
    placeholder,
    maxLength: max,
    value: text ?? now,
    "aria-invalid": wrong || undefined,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: save,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape" && text !== undefined) {
        e.stopPropagation();
        setText(undefined);
      } else if (e.key === "Enter" && !lines) {
        e.preventDefault();
        save();
      }
    },
  };
  return (
    <>
      {lines ? <Textarea height="content" resize="none" {...field} /> : <Input {...field} />}
      {wrong ? <Text as="span" variant="danger" role="alert">It cannot be empty.</Text> : null}
    </>
  );
}
