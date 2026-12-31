import { isDay } from "@twodb/app-kit";
import { IconButton, Input, Stack, Text, Textarea, type InputProps, type TextareaProps } from "@twodb/blocks";
import { X } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { setUnsaved } from "../lib/unsaved.ts";

/**
 * A text that is saved when the field is left, or with Enter. Escape takes it back. What others change meanwhile is shown,
 * unless something is being typed. `onSave` says what is wrong with it, if it is not possible.
 */
function useText(value: string, onSave: (text: string) => string | void, required?: boolean) {
  const key = useId();
  const [text, setText] = useState<string>();
  const [wrong, setWrong] = useState<string>();
  useEffect(() => {
    setUnsaved(key, text !== undefined && text !== value);
    return () => setUnsaved(key, false);
  }, [key, text, value]);
  const save = () => {
    const next = text?.trim();
    if (next === undefined || next === value || (required && !next)) return reset();
    const why = onSave(next);
    if (why) return setWrong(why);
    reset();
  };
  const reset = () => {
    setText(undefined);
    setWrong(undefined);
  };
  return {
    wrong,
    field: {
      value: text ?? value,
      "aria-invalid": wrong ? true : undefined,
      onChange: (e: { target: { value: string } }) => {
        setText(e.target.value);
        setWrong(undefined);
      },
      onBlur: save,
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          reset();
        } else if (e.key === "Enter") {
          e.preventDefault();
          save();
        }
      },
    },
  };
}

interface EditProps {
  label: string;
  value: string;
  onSave: (text: string) => string | void;
  /** An empty text is taken back instead of saved. */
  required?: boolean;
}
export function EditText({ label, value, onSave, required, onFocus, ...rest }: EditProps & Omit<InputProps, keyof EditProps | "onChange" | "onBlur" | "onKeyDown">) {
  const { field, wrong } = useText(value, onSave, required);
  return (
    <Stack grow>
      <Input aria-label={label} maxLength={500} {...rest} {...field} onFocus={onFocus} />
      {wrong ? <Text as="span" variant="danger" role="alert">{wrong}</Text> : null}
    </Stack>
  );
}
/** The same for a title, which can need more than one line of the screen. */
export function EditTitle({ label, value, onSave, disabled, font = "title" }: EditProps & Pick<TextareaProps, "disabled" | "font">) {
  const { field } = useText(value, (t) => onSave(t.replace(/\s*\n\s*/g, " ")), true);
  return <Textarea aria-label={label} rows={1} font={font} height="content" appearance="bare" resize="none" maxLength={500} disabled={disabled} minLines={1} maxLines={3} {...field} />;
}
/** A day, or none. */
export function EditDay({ label, value, onSave, disabled }: { label: string; value: string | null; onSave: (day: string | null) => void; disabled?: boolean }) {
  const [text, setText] = useState<string>();
  return (
    <Stack direction="row" gap="xs" align="center">
      <Input
        type="date"
        size="compact"
        aria-label={label}
        disabled={disabled}
        value={text ?? value ?? ""}
        max="9999-12-31"
        onChange={(e) => {
          const day = e.target.value;
          setText(day);
          // While the year is typed, it is one of the first after Christ.
          if (isDay(day) && day >= "1900" && day !== value) onSave(day);
        }}
        onBlur={() => {
          if (text === "" && value) onSave(null);
          setText(undefined);
        }}
      />
      {value && !disabled ? (
        <IconButton
          label={`${label}: none`}
          onClick={() => {
            setText(undefined);
            onSave(null);
          }}
        >
          <X />
        </IconButton>
      ) : null}
    </Stack>
  );
}
export function EditTime({ label, value, onSave, disabled }: { label: string; value: string | null; onSave: (time: string | null) => void; disabled?: boolean }) {
  const [text, setText] = useState<string>();
  const save = () => {
    if (text !== undefined && text !== (value ?? "")) onSave(text || null);
    setText(undefined);
  };
  return <Input type="time" size="compact" aria-label={label} disabled={disabled} value={text ?? value ?? ""} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} />;
}
