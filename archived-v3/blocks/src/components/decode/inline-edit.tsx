import { useEffect, useRef, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { cn } from "../../lib/utils";

const textSizeClass = { title: "text-[18px] font-semibold", subtitle: "mt-0.5 text-[13px] text-ink-muted" } as const;

/** Click-to-edit text. Enter / blur saves, Esc cancels. A required field (`required`) can't be emptied. */

export function InlineEdit({
  value,
  placeholder,
  onSave,
  textSize = "title",
  disabled,
  required,
}: {
  value: string;
  placeholder: string;
  onSave: (v: string) => Promise<void>;
  /** title: 18px semibold; subtitle: 13px muted. */
  textSize?: "title" | "subtitle";
  disabled?: boolean;
  required?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const skip = useRef(false);
  useEffect(() => setDraft(value), [value]);

  const commit = async () => {
    setEditing(false);
    const v = draft.trim();
    if (skip.current) {
      skip.current = false;
      return setDraft(value);
    }
    if (v === value || (!v && required)) return setDraft(value);
    setBusy(true);
    try {
      await onSave(v);
    } catch {
      setDraft(value);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <Input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            skip.current = true;
            (e.target as HTMLInputElement).blur();
          }
        }}
        appearance="bare"
        size={textSize === "title" ? "title" : "compact"}
      />
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size={textSize === "title" ? "compact" : "xs"}
      align="start"
      disabled={disabled}
      onClick={() => setEditing(true)}
      title={disabled ? undefined : "Click to edit"}
    >
      <span className={cn("min-w-0 truncate", textSizeClass[textSize], !value && "italic opacity-70")}>{value || placeholder}</span>
      {busy ? (
        <Loader2 className="size-3 shrink-0 animate-spin" />
      ) : !disabled ? (
        <Pencil className="size-3 shrink-0 opacity-0 transition-opacity hover:opacity-60" />
      ) : null}
    </Button>
  );
}
