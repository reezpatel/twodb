import { cva, type VariantProps } from "class-variance-authority";
import { Layers } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Avatar } from "../../ui/avatar/avatar";
import { Text } from "../../ui/text/text";
import type { EngageAccount } from "../engage-types";

const rowVariants = cva("flex w-full items-center gap-3 rounded-[8px] text-left outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: {
    density: { regular: "px-3 py-2.5", compact: "px-2 py-1.5" },
    selected: { true: "bg-stone", false: "hover:bg-stone/60" },
  },
  defaultVariants: { density: "regular", selected: false },
});

export interface AccountSwitcherProps extends VariantProps<typeof rowVariants> {
  accounts: EngageAccount[];
  /** `undefined` = unified view across every account. */
  selectedId: string | undefined;
  onSelect: (id: string | undefined) => void;
  allLabel?: string;
  /** `list` shows full rows; `rail` shows avatars only (tablet and collapsed sidebars). */
  layout?: "list" | "rail";
  className?: string;
}

/** Choose one account or the unified "All accounts" view. */
export function AccountSwitcher({ accounts, selectedId, onSelect, allLabel = "All accounts", layout = "list", density, className }: AccountSwitcherProps) {
  const total = accounts.reduce((n, a) => n + (a.unread ?? 0), 0);
  if (layout === "rail") {
    return (
      <div data-slot="account-switcher" data-layout="rail" className={cn("flex flex-col items-center gap-2", className)}>
        <button type="button" aria-label={allLabel} title={allLabel} aria-pressed={!selectedId} onClick={() => onSelect(undefined)} className={cn("flex size-9 items-center justify-center rounded-full border border-outline", selectedId ? "bg-paper text-ink-muted" : "bg-ink text-paper")}>
          <Layers className="size-4" />
        </button>
        {accounts.map((a) => (
          <button key={a.id} type="button" title={a.label} aria-label={a.label} aria-pressed={selectedId === a.id} onClick={() => onSelect(a.id)} className={cn("rounded-full outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", selectedId === a.id ? "ring-2 ring-ink" : "opacity-80")}>
            <Avatar name={a.label} tone={a.tone} size="sm" />
          </button>
        ))}
      </div>
    );
  }
  return (
    <div data-slot="account-switcher" role="listbox" aria-label="Accounts" className={cn("flex flex-col gap-0.5", className)}>
      <button type="button" role="option" aria-selected={!selectedId} onClick={() => onSelect(undefined)} className={rowVariants({ density, selected: !selectedId })}>
        <span className="flex size-7 items-center justify-center rounded-full bg-ink text-paper"><Layers className="size-3.5" /></span>
        <Text variant="body" weight="medium" grow>{allLabel}</Text>
        {total ? <Text variant="caption">{total}</Text> : null}
      </button>
      {accounts.map((a) => (
        <button key={a.id} type="button" role="option" aria-selected={selectedId === a.id} onClick={() => onSelect(a.id)} className={rowVariants({ density, selected: selectedId === a.id })}>
          <Avatar name={a.label} tone={a.tone} size="sm" status={a.sync === "error" ? "busy" : undefined} />
          <span className="min-w-0 flex-1">
            <Text variant="body" weight="medium" truncate>{a.label}</Text>
            <Text variant="caption" truncate>{a.address}</Text>
          </span>
          {a.unread ? <Text variant="caption">{a.unread}</Text> : null}
        </button>
      ))}
    </div>
  );
}
