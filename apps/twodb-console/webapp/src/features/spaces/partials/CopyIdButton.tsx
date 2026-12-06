import { Check } from "lucide-react";

export interface CopyIdButtonProps {
  value: string;
  copied: boolean;
  onCopy: () => void;
}

/** Dumb/presentational — "Copy" → "Copied" toggle beside a monospace id. The id itself stays visible and selectable. */
export function CopyIdButton({ value, copied, onCopy }: CopyIdButtonProps) {
  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={copied ? "Copied" : `Copy ${value}`}
      className={
        copied
          ? "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium text-success outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
          : "shrink-0 cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium text-ink-muted outline-none transition-colors hover:bg-stone hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
      }
    >
      {copied ? (
        <>
          <Check size={11} strokeWidth={2} aria-hidden />
          Copied
        </>
      ) : (
        "Copy"
      )}
    </button>
  );
}

