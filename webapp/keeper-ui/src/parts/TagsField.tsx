import { messageOf } from "@twodb/app-kit";
import { Field, TokenInput } from "@twodb/blocks";
import { useState } from "react";

export function TagsField({ value, onChange, suggestions = [], label = "Tags" }: { value: string[]; onChange: (tags: string[]) => void; suggestions?: string[]; label?: string }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const names = raw.split(/[,;\n]/).map((name) => name.trim()).filter(Boolean);
    if (!names.length) return;
    const known = new Set(value.map((name) => name.toLocaleLowerCase()));
    onChange([...value, ...names.filter((name) => !known.has(name.toLocaleLowerCase()))]);
    setText("");
  };
  const matching = suggestions.filter((name) => !value.some((tag) => tag.toLocaleLowerCase() === name.toLocaleLowerCase()) && name.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase())).slice(0, 8);
  return (
    <Field label={label} hint="Press Enter or use a comma to add a tag. Tags remain private text.">
      <TokenInput
        appearance="box"
        label={label}
        tokens={value.map((label) => ({ label }))}
        text={text}
        onText={setText}
        onAdd={add}
        onPick={(id) => { onChange([...value, id]); setText(""); }}
        onRemove={(index) => onChange(value.filter((_, i) => i !== index))}
        suggestions={matching.map((name) => ({ id: name, label: name }))}
        placeholder={value.length ? "Add another tag" : "research, reference, read-later"}
      />
    </Field>
  );
}

export function errorMessage(error: unknown): string { return messageOf(error); }
