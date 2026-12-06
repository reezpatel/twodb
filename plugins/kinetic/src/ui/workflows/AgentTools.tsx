import { Check, Search } from "lucide-react";
import { useMemo, useState } from "react";

export function AgentTools({
  catalog,
  inherited,
  value,
  onChange,
}: {
  catalog: Array<{ name: string; description: string }>;
  inherited: string[];
  value: string[] | undefined;
  onChange: (tools: string[] | undefined) => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => catalog.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(query.toLowerCase())), [catalog, query]);
  const selected = (value ?? inherited).filter((t) => t !== "__none__");
  const all = selected.length === 0 && !value?.includes("__none__");
  const toggle = (name: string) => {
    const base = value ?? inherited;
    onChange(base.includes(name) ? base.filter((t) => t !== name) : [...base, name]);
  };
  return (
    <section className="rounded-lg border border-line">
      <div className="border-b border-line p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium">Agent tools</span>
          <button type="button" className="text-xs text-accent" onClick={() => onChange(undefined)}>
            Reset to agent
          </button>
        </div>
        <p className="mt-1 text-[11px] leading-4 text-ink-muted">
          {value === undefined
            ? `Inherited from the agent (${inherited.length ? `${inherited.length} selected` : "all tools"}).`
            : `Workflow override: ${selected.length ? `${selected.length} selected` : "all tools"}.`}
        </p>
        <div className="relative mt-2">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-ink-muted" />
          <input
            className="w-full rounded-md border border-line bg-surface py-2 pl-8 pr-2 text-xs"
            placeholder="Search tools…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="mt-2 flex gap-3 text-[11px]">
          <button type="button" className="text-accent" onClick={() => onChange([])}>
            Allow all
          </button>
          <button type="button" className="text-accent" onClick={() => onChange(catalog.map((t) => t.name))}>
            Select catalog
          </button>
          <button type="button" className="text-accent" onClick={() => onChange(["__none__"])}>
            Select none
          </button>
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto p-1">
        {filtered.map((tool) => {
          const checked = all || selected.includes(tool.name);
          return (
            <label key={tool.name} className="flex cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-stone/50">
              <input
                type="checkbox"
                className="mt-0.5 accent-[var(--accent)]"
                checked={checked}
                onChange={() => {
                  if (all) onChange(catalog.map((t) => t.name).filter((t) => t !== tool.name));
                  else toggle(tool.name);
                }}
              />
              <span className="min-w-0">
                <span className="block font-mono text-[11px]">{tool.name}</span>
                <span className="block text-[11px] leading-4 text-ink-muted">{tool.description}</span>
              </span>
            </label>
          );
        })}
        {!filtered.length && <p className="p-4 text-center text-xs text-ink-muted">No tools match.</p>}
      </div>
      {value?.includes("__none__") && (
        <p className="border-t border-line p-2 text-[11px] text-ink-muted">
          <Check className="mr-1 inline size-3" />
          All tools disabled for this node.
        </p>
      )}
    </section>
  );
}
