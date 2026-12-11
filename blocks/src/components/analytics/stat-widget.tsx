import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/** Titled dashboard tile: header (title + meta) over a flexible body. */
function StatWidget({ title, meta, children, className }: { title: React.ReactNode; meta?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section data-slot="stat-widget" className={cn("flex h-full flex-col gap-4 p-4", className)}>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[14px] leading-none">
        <h3 className="truncate text-[12px] font-semibold tracking-wide text-ink-muted uppercase">{title}</h3>
        {meta ? <span className="shrink-0 text-[13px] text-ink-muted">{meta}</span> : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

/** Large figure with an optional unit. */
function BigNumber({ children, unit }: { children: React.ReactNode; unit?: string }) {
  return (
    <p className="text-[28px] leading-none font-normal tracking-tight text-ink tabular-nums">
      {children}
      {unit ? (
        <span className="text-[13px] tracking-normal text-ink-muted">
          {"\u00a0"}
          {unit}
        </span>
      ) : null}
    </p>
  );
}

const deltaVariants = cva("text-[14px] tabular-nums", {
  variants: { tone: { good: "text-success", bad: "text-destructive" } },
});

/** Percent change; `good` says which direction is positive. */
function Delta({ value, good = "up" }: { value: number; good?: "up" | "down" }) {
  const up = value >= 0;
  const tone: VariantProps<typeof deltaVariants>["tone"] = up === (good === "up") ? "good" : "bad";
  return (
    <span className={deltaVariants({ tone })}>
      <span aria-hidden="true">{up ? "↑" : "↓"} </span>
      {Math.abs(value)}%
    </span>
  );
}

const dotVariants = cva("relative size-2 rounded-full", {
  variants: { tone: { ok: "bg-success", warn: "bg-warning", err: "bg-destructive", idle: "bg-ink-muted/60" } },
  defaultVariants: { tone: "idle" },
});
const pingVariants = cva("absolute inset-0 animate-ping rounded-full opacity-50 motion-reduce:hidden", {
  variants: { tone: { ok: "bg-success", warn: "bg-warning", err: "bg-destructive", idle: "bg-ink-muted/60" } },
});

/** Status dot, optionally pulsing. */
function StatusDot({ tone = "idle", pulse = false }: { tone?: "ok" | "warn" | "err" | "idle"; pulse?: boolean }) {
  return (
    <span aria-hidden="true" className="relative inline-flex size-2 shrink-0">
      {pulse ? <span className={pingVariants({ tone })} /> : null}
      <span className={dotVariants({ tone })} />
    </span>
  );
}

/** `<dt>/<dd>` row: label left, tabular value right. */
function StatRow({ children, value }: { children: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <dt className="flex min-w-0 items-center gap-2 truncate text-ink">{children}</dt>
      <dd className="ml-auto text-ink-muted tabular-nums">{value}</dd>
    </div>
  );
}

const swatchVariants = cva("size-1.5 shrink-0 rounded-full", {
  variants: { shade: { strong: "bg-info", medium: "bg-info/60", soft: "bg-info/35", other: "bg-ink/20" } },
  defaultVariants: { shade: "strong" },
});
function Swatch({ shade }: VariantProps<typeof swatchVariants>) {
  return <span aria-hidden="true" className={swatchVariants({ shade })} />;
}

export { StatWidget, BigNumber, Delta, StatusDot, StatRow, Swatch, swatchVariants };
