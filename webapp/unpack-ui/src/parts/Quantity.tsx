import { Button } from "@twodb/blocks";
import { Minus, Plus } from "lucide-react";
import type { ItemRow } from "../types.ts";

export function Quantity({ item, busy = false, onChange, large = false }: { item: ItemRow; busy?: boolean; onChange: (delta: number) => void; large?: boolean }) {
  const size = large ? "iconLg" : "iconMd";
  return (
    <div className="inline-flex shrink-0 items-center rounded-lg border border-outline bg-paper p-0.5" aria-label={`Quantity of ${item.name}`}>
      <Button type="button" variant="ghost" size={size} aria-label={`Remove one ${item.unit || "piece"} of ${item.name}`} disabled={busy || item.quantity <= 0} onClick={() => onChange(-1)}>
        <Minus />
      </Button>
      <output className={large ? "min-w-20 text-center font-sans text-lg font-semibold tabular-nums" : "min-w-12 text-center font-sans text-sm font-semibold tabular-nums"} aria-label={`${item.quantity} ${item.unit}`}>
        {item.quantity}
      </output>
      <Button type="button" variant="ghost" size={size} aria-label={`Add one ${item.unit || "piece"} of ${item.name}`} disabled={busy || item.quantity >= Number.MAX_SAFE_INTEGER} onClick={() => onChange(1)}>
        <Plus />
      </Button>
      <span className={large ? "pr-3 text-sm text-ink-muted" : "sr-only"}>{item.unit}</span>
    </div>
  );
}
