export interface FeatureLinkButtonProps {
  label: string;
  onClick: () => void;
  title?: string;
  /** `danger` for destructive actions (delete). */
  tone?: "neutral" | "danger";
  disabled?: boolean;
}

/** Dumb/presentational — the quiet inline text action used in table rows ("Rename", "Delete"). */
export function FeatureLinkButton({ label, onClick, title, tone = "neutral", disabled }: FeatureLinkButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={
        tone === "danger"
          ? "cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-destructive disabled:pointer-events-none disabled:opacity-45"
          : "cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium text-ink-muted outline-none transition-colors hover:bg-stone hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-45"
      }
    >
      {label}
    </button>
  );
}

