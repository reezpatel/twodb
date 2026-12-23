import { Braces, ChevronDown, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { VariableItem } from "../lib/variables.js";

export function VariablePicker({ variables, onPick, prompt = false }: { variables: VariableItem[]; onPick: (value: string) => void; prompt?: boolean }) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const filtered = useMemo(() => variables.filter((v) => `${v.label} ${v.path}`.toLowerCase().includes(query.toLowerCase())), [variables, query]);
  return (
    <div className="relative">
      <button
        type="button"
        className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-muted hover:bg-stone"
        onClick={() => setOpen((v) => !v)}
      >
        <Braces className="size-3" />
        Insert variable
        <ChevronDown className="size-3" />
      </button>
      {open && (
        <div className="absolute left-0 z-50 mt-1 w-80 overflow-hidden rounded-lg border border-line bg-surface shadow-xl">
          <div className="relative border-b border-line p-2">
            <Search className="absolute left-4 top-4 size-3.5 text-ink-muted" />
            <input
              autoFocus
              className="w-full rounded-md bg-stone/60 py-2 pl-8 pr-2 text-xs outline-none"
              placeholder="Search available variables…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="max-h-72 overflow-y-auto p-1">
            {filtered.map((v) => (
              <button
                type="button"
                key={v.path}
                className="block w-full rounded-md px-2 py-2 text-left hover:bg-stone/60"
                onClick={() => {
                  onPick(v.path);
                  setOpen(false);
                }}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px]">{v.label}</span>
                  <span className="shrink-0 rounded bg-stone px-1.5 py-0.5 text-[10px] text-ink-muted">{v.type}</span>
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-accent">
                  {prompt ? v.path.replace(/^\{\{ \$nodes\.([\w-]+)\.output((?:\.[\w$-]+)*) \}\}$/, (_, key, path) => `\${${key}${path}}`) : v.path}
                </span>
                {v.description && <span className="mt-0.5 block text-[11px] text-ink-muted">{v.description}</span>}
              </button>
            ))}
            {!filtered.length && <p className="p-5 text-center text-xs text-ink-muted">No upstream variables. Connect and configure an upstream node first.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
