import { cva, type VariantProps } from "class-variance-authority";

export type QuotaTone = "ok" | "warn" | "danger" | "none";

/** Ratio (0–1+) → tone: <50% ok, 50–80% warn, >80% danger. */
export function quotaTone(ratio: number | null): QuotaTone {
  if (ratio === null) return "none";
  if (ratio > 0.8) return "danger";
  if (ratio >= 0.5) return "warn";
  return "ok";
}

const segmentVariants = cva("w-3 flex-1 rounded-[1px]", {
  variants: { tone: { ok: "bg-info", warn: "bg-warning", danger: "bg-destructive", none: "bg-ink-muted" }, filled: { true: "", false: "!bg-info/15" } },
});

/** Segmented usage meter (default 8 blocks). */
function QuotaBlocks({ ratio, blocks = 8 }: { ratio: number; blocks?: number }) {
  const filled = Math.round(Math.min(1, ratio) * blocks);
  const tone = quotaTone(ratio);
  return (
    <div className="flex h-3.5 items-end gap-1" role="img" aria-label={`${Math.round(ratio * 100)}% used`}>
      {Array.from({ length: blocks }, (_, i) => (
        <span key={i} className={`${segmentVariants({ tone, filled: i < filled })} h-3.5`} />
      ))}
    </div>
  );
}

const barFillVariants = cva("block h-full rounded-[3px]", {
  variants: { tone: { ok: "bg-info", warn: "bg-warning", danger: "bg-destructive", none: "bg-ink-muted" } },
});
const barTrackVariants = cva("overflow-hidden rounded-[3px] bg-ink/10", {
  variants: { size: { md: "h-[15px]", lg: "h-[15px] lg:h-[30px]" } },
  defaultVariants: { size: "md" },
});

/** Continuous horizontal usage bar. */
function QuotaBar({ ratio, size }: { ratio: number } & VariantProps<typeof barTrackVariants>) {
  return (
    <div className={barTrackVariants({ size })}>
      <span className={barFillVariants({ tone: quotaTone(ratio) })} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
    </div>
  );
}

const quotaTextVariants = cva("text-[11px] font-medium tabular-nums", {
  variants: { tone: { ok: "text-info", warn: "text-warning", danger: "text-destructive", none: "text-ink-muted" } },
});
function QuotaPercentLabel({ ratio, children }: { ratio: number | null; children: React.ReactNode }) {
  return <span className={quotaTextVariants({ tone: quotaTone(ratio) })}>{children}</span>;
}

export { QuotaBlocks, QuotaBar, QuotaPercentLabel };
