import * as React from "react";
import { Brain, Check, Search, Sparkles, X } from "lucide-react";
import { cva } from "class-variance-authority";
import { Input } from "../design-elements/atoms/input/input";

export interface ModelListItem {
  modelId: string;
  displayName: string | null;
  contextWindow: number | null;
  thinking: boolean;
  thinkingLevel: string[];
  /** USD per 1M tokens. */
  costInput: number | null;
  costOutput: number | null;
}

const rowVariants = cva("flex w-full items-center gap-3 rounded-[6px] px-2.5 py-2 text-left outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { current: { true: "bg-stone", false: "" } },
  defaultVariants: { current: false },
});

const fmtCost = (v: number | null) => (v === null ? null : `$${v < 10 ? v.toFixed(2) : v.toFixed(0)}/M`);
const fmtCtx = (n: number | null) =>
  !n ? null : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-[4px] bg-stone px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted">{children}</span>;
}

function ModelRow({ m, isDefault, onSetDefault }: { m: ModelListItem; isDefault: boolean; onSetDefault: (id: string) => void }) {
  const inPrice = fmtCost(m.costInput);
  const outPrice = fmtCost(m.costOutput);
  const ctx = fmtCtx(m.contextWindow);
  return (
    <button type="button" title={isDefault ? "Default model" : "Set as default model"} className={rowVariants({ current: isDefault })} onClick={() => onSetDefault(m.modelId)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[14px] font-medium text-ink">{m.displayName ?? m.modelId}</span>
          {m.thinking ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-outline bg-stone px-1 py-0.5 text-[10px] font-medium text-ink-muted">
              <Brain className="size-2.5" strokeWidth={2} />
              {m.thinkingLevel[0] ?? "think"}
            </span>
          ) : null}
        </span>
        <span className="flex items-center gap-1.5 truncate font-mono text-[11px] text-ink-muted">
          {isDefault ? <Check className="size-3 shrink-0 text-ink" strokeWidth={2.5} /> : null}
          {m.modelId}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {ctx ? <Chip>{ctx} ctx</Chip> : null}
        {inPrice || outPrice ? (
          <Chip>
            {inPrice ?? "?"} / {outPrice ?? "?"}
          </Chip>
        ) : null}
      </div>
    </button>
  );
}

export interface ModelListProps {
  /** `null` = not loaded yet. */
  models: ModelListItem[] | null;
  defaultModel?: string | null;
  onLoad: () => void;
  onSetDefault: (modelId: string) => void;
}

/** Searchable list of a connection's models; click a row to make it the default. */
function ModelList({ models, defaultModel, onLoad, onSetDefault }: ModelListProps) {
  const [query, setQuery] = React.useState("");
  if (!models) {
    return (
      <button className="flex w-full items-center gap-2 px-4 py-1.5 text-[13px] text-ink-muted hover:text-ink" onClick={onLoad}>
        <Sparkles className="size-3.5" />
        Load models
      </button>
    );
  }
  if (models.length === 0) {
    return (
      <div className="flex flex-col gap-1 px-4 py-2 text-center">
        <p className="text-[13px] font-medium text-ink-muted">No models found</p>
        <p className="text-[12px] text-ink-muted/70">Refresh pulls them from the provider.</p>
      </div>
    );
  }
  const q = query.trim().toLowerCase();
  const filtered = q ? models.filter((m) => `${m.modelId} ${m.displayName ?? ""}`.toLowerCase().includes(q)) : models;
  return (
    <div data-slot="model-list" className="flex min-h-0 flex-1 flex-col px-2">
      <div className="relative mb-2 shrink-0 px-1">
        <Search aria-hidden className="absolute top-2 left-3.5 size-3.5 text-ink-muted" />
        <Input size="sm" className="px-7" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models…" />
        {query ? (
          <button aria-label="Clear search" className="absolute top-1.5 right-3 text-ink-muted hover:text-ink" onClick={() => setQuery("")}>
            <X className="size-3.5" strokeWidth={2} />
          </button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
        {filtered.length === 0 ? (
          <p className="px-2 py-2 text-center text-[12px] text-ink-muted">Nothing matches "{query}" — try a different search.</p>
        ) : (
          filtered.map((m) => <ModelRow key={m.modelId} m={m} isDefault={m.modelId === defaultModel} onSetDefault={onSetDefault} />)
        )}
      </div>
    </div>
  );
}

export { ModelList };
