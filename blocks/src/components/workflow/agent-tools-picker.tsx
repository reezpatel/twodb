import { Check, Search } from "lucide-react";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { Checkbox } from "../ui/form/checkbox";
import { Input } from "../design-elements/atoms/input/input";

export interface AgentToolOption {
  name: string;
  description: string;
}

export interface AgentToolsPickerProps {
  catalog: AgentToolOption[];
  /** Tools inherited from the agent. */
  inherited: string[];
  /** Workflow override. `undefined` = inherit; `["__none__"]` = all disabled; `[]` = allow all. */
  value: string[] | undefined;
  onChange: (tools: string[] | undefined) => void;
}

/** Tool allow-list editor with inherit/override semantics. */
function AgentToolsPicker({ catalog, inherited, value, onChange }: AgentToolsPickerProps) {
  const [query, setQuery] = React.useState("");
  const filtered = React.useMemo(() => catalog.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(query.toLowerCase())), [catalog, query]);
  const selected = (value ?? inherited).filter((t) => t !== "__none__");
  const all = selected.length === 0 && !value?.includes("__none__");
  const toggle = (name: string) => {
    const base = value ?? inherited;
    onChange(base.includes(name) ? base.filter((t) => t !== name) : [...base, name]);
  };
  return (
    <section data-slot="agent-tools-picker" className="rounded-lg border border-outline">
      <div className="border-b border-outline p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-ink">Agent tools</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            Reset to agent
          </Button>
        </div>
        <p className="mt-1 text-[11px] leading-4 text-ink-muted">
          {value === undefined
            ? `Inherited from the agent (${inherited.length ? `${inherited.length} selected` : "all tools"}).`
            : `Workflow override: ${selected.length ? `${selected.length} selected` : "all tools"}.`}
        </p>
        <div className="relative mt-2">
          <Search aria-hidden className="absolute top-2 left-2.5 size-3.5 text-ink-muted" />
          <Input size="sm" className="pl-8" placeholder="Search tools…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="mt-2 flex gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            Allow all
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(catalog.map((t) => t.name))}>
            Select catalog
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(["__none__"])}>
            Select none
          </Button>
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto p-1">
        {filtered.map((tool) => (
          <label key={tool.name} className="flex cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-stone">
            <Checkbox
              className="mt-0.5 size-4"
              checked={all || selected.includes(tool.name)}
              onCheckedChange={() => (all ? onChange(catalog.map((t) => t.name).filter((t) => t !== tool.name)) : toggle(tool.name))}
            />
            <span className="min-w-0">
              <span className="block font-mono text-[11px] text-ink">{tool.name}</span>
              <span className="block text-[11px] leading-4 text-ink-muted">{tool.description}</span>
            </span>
          </label>
        ))}
        {!filtered.length ? <p className="p-4 text-center text-xs text-ink-muted">No tools match.</p> : null}
      </div>
      {value?.includes("__none__") ? (
        <p className="border-t border-outline p-2 text-[11px] text-ink-muted">
          <Check className="mr-1 inline size-3" />
          All tools disabled for this node.
        </p>
      ) : null}
    </section>
  );
}

export { AgentToolsPicker };
