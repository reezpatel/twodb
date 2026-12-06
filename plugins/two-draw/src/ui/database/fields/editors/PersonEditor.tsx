import { createContext, useContext, useMemo, useState } from "react";
import { Check, Plus } from "lucide-react";
import { personSuggestions } from "./person-suggestions.js";

/** Rows of the database on screen — the person editor suggests names already used in it. */
export const PersonSuggestionsContext = createContext<readonly { values: Record<string, unknown> }[]>([]);

/** Person field editorrows: readonly { values: Record<string, unknown> }[], fieldId: string): string[] {
  const names = new Set<string>();
  for (const r of rows) {
    const v = r.values[fieldId];
    for (const n of Array.isArray(v) ? v : []) if (typeof n === "string" && n.trim()) names.add(n);
  }
  return [...names];
}

/**
 * Person field editor: pick from names already used in this database (rows on screen) or type a new one —
 * people are plain text values (text[]), not workspace members.
 */
export function PersonEditor({ value, onChange, fieldId }: { value: unknown; onChange: (v: unknown) => void; fieldId?: string }) {
  const rows = useContext(PersonSuggestionsContext);
  const [draft, setDraft] = useState("");
  const selected = (value as string[] | null) ?? [];
  const known = useMemo(() => (fieldId ? personSuggestions(rows, fieldId) : []), [rows, fieldId]);
  const options = useMemo(
    () => [...new Set([...known, ...selected])].filter((n) => !draft || n.toLowerCase().includes(draft.toLowerCase())).sort(),
    [known, selected, draft],
  );
  const toggle = (name: string) => onChange(selected.includes(name) ? selected.filter((x) => x !== name) : [...selected, name]);
  const add = (raw: string) => {
    const name = raw.trim();
    if (!name || selected.includes(name)) return;
    onChange([...selected, name]);
    setDraft("");
  };
  return (
    <div className="w-[240px] p-1">
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.preventDefault(), add(draft));
        }}
        placeholder="Type a name…"
        className="mb-1 h-7 w-full rounded-md border border-outline bg-paper px-2 text-[13px] outline-none focus:border-ion-deep"
      />
      {options.map((name) => (
        <button
          key={name}
          type="button"
          onClick={() => toggle(name)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-ink/[0.06]"
        >
          <span className="flex size-5 items-center justify-center rounded-full bg-ion/50 text-[10px] font-semibold uppercase">{name.slice(0, 1)}</span>
          <span className="min-w-0 flex-1 truncate text-left">{name}</span>
          {selected.includes(name) ? <Check size={14} className="text-ink-muted" /> : null}
        </button>
      ))}
      {draft.trim() && !options.includes(draft.trim()) ? (
        <button type="button" onClick={() => add(draft)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-ink/[0.06]">
          <Plus size={14} className="text-ink-muted" /> <span className="truncate">Add “{draft.trim()}”</span>
        </button>
      ) : null}
      {!options.length && !draft.trim() ? <div className="px-2 py-1.5 text-[13px] text-ink-muted">Type a name to assign someone</div> : null}
    </div>
  );
}
