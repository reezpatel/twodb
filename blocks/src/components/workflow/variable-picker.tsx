import { Braces, ChevronDown, Search } from "lucide-react";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { Input } from "../design-elements/atoms/input/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover/popover";
import type { VariableOption } from "./workflow-types";

export interface VariablePickerProps {
  variables: VariableOption[];
  onPick: (path: string) => void;
  /** Rewrite a picked path for display (e.g. `{{ $nodes.a.output.x }}` → `${a.x}` for prompts). */
  formatPath?: (path: string) => string;
}

/** Popover list of upstream variables to insert into a field. */
function VariablePicker({ variables, onPick, formatPath }: VariablePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const filtered = React.useMemo(() => variables.filter((v) => `${v.label} ${v.path}`.toLowerCase().includes(query.toLowerCase())), [variables, query]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="sm">
          <Braces /> Insert variable <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent size="lg" padding="none">
        <div className="relative border-b border-outline p-2">
          <Search aria-hidden className="absolute top-4.5 left-4 size-3.5 text-ink-muted" />
          <Input size="sm" className="pl-7" autoFocus placeholder="Search available variables…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="max-h-72 overflow-y-auto p-1">
          {filtered.map((v) => (
            <button
              type="button"
              key={v.path}
              className="block w-full rounded-md px-2 py-2 text-left outline-none hover:bg-stone focus-visible:bg-stone"
              onClick={() => {
                onPick(v.path);
                setOpen(false);
              }}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px] text-ink">{v.label}</span>
                <span className="shrink-0 rounded bg-stone px-1.5 py-0.5 text-[10px] text-ink-muted">{v.type}</span>
              </span>
              <span className="mt-0.5 block truncate font-mono text-[10px] text-ion-deep">{formatPath ? formatPath(v.path) : v.path}</span>
              {v.description ? <span className="mt-0.5 block text-[11px] text-ink-muted">{v.description}</span> : null}
            </button>
          ))}
          {!filtered.length ? <p className="p-5 text-center text-xs text-ink-muted">No upstream variables. Connect and configure an upstream node first.</p> : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { VariablePicker };
