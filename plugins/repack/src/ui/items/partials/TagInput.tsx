import { Button, IconButton, Input } from "@twodb/blocks";
import { Plus, X } from "lucide-react";

export function TagInput({
  tags,
  input,
  onInput,
  onAdd,
  onRemove,
  suggestions,
}: {
  tags: string[];
  input: string;
  onInput: (v: string) => void;
  onAdd: (t: string) => void;
  onRemove: (t: string) => void;
  suggestions: string[];
}) {
  return (
    <div className="space-y-2">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-outline bg-paper px-2 py-1.5 focus-within:border-ink/30">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-[6px] bg-ink px-2.5 py-0.5 text-xs font-semibold text-paper">
            {t}
            <IconButton label={`Remove ${t}`} size="sm" onClick={() => onRemove(t)} className="size-4 opacity-60 hover:opacity-100">
              <X className="size-3" />
            </IconButton>
          </span>
        ))}
        <Input
          size="sm"
          appearance="bare"
          value={input}
          onChange={(e) => (e.target.value.endsWith(",") ? onAdd(e.target.value) : onInput(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd(input);
            } else if (e.key === "Backspace" && !input && tags.length) onRemove(tags[tags.length - 1]);
          }}
          placeholder={tags.length ? "" : "Add tags…"}
          className="min-w-24 flex-1 px-1"
        />
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <Button type="button" variant="dashed" size="xs" key={s} onClick={() => onAdd(s)}>
              <Plus className="size-3" />
              {s}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
