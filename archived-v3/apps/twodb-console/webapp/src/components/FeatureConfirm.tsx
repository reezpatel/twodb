import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@twodb/blocks";

export interface FeatureConfirmProps {
  /** Short question shown before the buttons, e.g. `Delete "Lab"?` */
  prompt: ReactNode;
  busy: boolean;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Dumb/presentational — the inline two-click confirmation that replaces a row's actions ("Delete? [Delete] [Cancel]"). */
export function FeatureConfirm({ prompt, busy, confirmLabel = "Delete", onConfirm, onCancel }: FeatureConfirmProps) {
  return (
    <span role="alert" className="flex items-center gap-1.5 text-[12px] text-ink">
      <span className="max-w-[260px] truncate">{prompt}</span>
      <Button size="sm" variant="danger" disabled={busy} onClick={onConfirm} className="gap-1.5">
        {busy && <Loader2 size={13} className="animate-spin" aria-hidden />}
        {busy ? `${confirmLabel}…` : confirmLabel}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </span>
  );
}

