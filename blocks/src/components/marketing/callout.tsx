import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/* ---------- PullQuote — a single highlighted sentence ---------- */

const pullQuoteVariants = cva("font-sans text-balance", {
  variants: {
    size: {
      md: "text-xl leading-snug font-medium sm:text-2xl",
      lg: "text-2xl leading-snug font-semibold tracking-[-0.01em] sm:text-3xl",
    },
    tone: { ink: "text-ink", inverse: "text-paper" },
    rule: {
      none: "",
      left: "border-l-2 border-ion-deep pl-5 sm:pl-6",
    },
    align: { start: "", center: "text-center" },
  },
  defaultVariants: { size: "md", tone: "ink", rule: "left", align: "start" },
});

export interface PullQuoteProps extends React.ComponentProps<"blockquote">, VariantProps<typeof pullQuoteVariants> {}

function PullQuote({ size, tone, rule, align, className, ...props }: PullQuoteProps) {
  return <blockquote data-slot="pull-quote" className={cn(pullQuoteVariants({ size, tone, rule, align }), className)} {...props} />;
}

/* ---------- Legend — the four-zone key ---------- */

export type LegendZone = "ion" | "tritium" | "transmute" | "materials" | "glow" | "stone";

const swatchClass: Record<LegendZone, string> = {
  ion: "bg-ion",
  tritium: "bg-tritium",
  transmute: "bg-transmute",
  materials: "bg-materials",
  glow: "bg-glow",
  stone: "bg-stone",
};

const legendVariants = cva("grid gap-x-6 gap-y-3", {
  variants: {
    columns: { 1: "grid-cols-1", 2: "grid-cols-2", 4: "grid-cols-2 sm:grid-cols-4" },
    size: { sm: "text-[13px]", md: "text-[15px]" },
  },
  defaultVariants: { columns: 2, size: "md" },
});

export interface LegendProps extends React.ComponentProps<"ul">, VariantProps<typeof legendVariants> {
  items: { zone: LegendZone; label: React.ReactNode }[];
}

function Legend({ columns, size, items, className, ...props }: LegendProps) {
  return (
    <ul data-slot="legend" className={cn(legendVariants({ columns, size }), className)} {...props}>
      {items.map((it, i) => (
        <li key={i} className="flex items-center gap-3 font-sans text-ink-muted">
          <span aria-hidden className={cn("size-5 shrink-0 rounded-[4px] border border-outline-strong", swatchClass[it.zone])} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/* ---------- Cue — inline tracked-caps bar, e.g. "SELF-HOSTED · SECOND BRAIN" ---------- */

const cueVariants = cva("inline-flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] uppercase tracking-[0.18em] sm:text-xs", {
  variants: {
    tone: { muted: "text-ink-muted", ink: "text-ink", inverse: "text-paper/70" },
    frame: { none: "", pill: "rounded-full border border-outline px-3 py-1.5" },
  },
  defaultVariants: { tone: "muted", frame: "none" },
});

export interface CueProps extends React.ComponentProps<"p">, VariantProps<typeof cueVariants> {
  items: React.ReactNode[];
}

function Cue({ tone, frame, items, className, ...props }: CueProps) {
  return (
    <p data-slot="cue" className={cn(cueVariants({ tone, frame }), className)} {...props}>
      {items.map((it, i) => (
        <React.Fragment key={i}>
          {i > 0 ? (
            <span aria-hidden className="opacity-50">
              ·
            </span>
          ) : null}
          <span>{it}</span>
        </React.Fragment>
      ))}
    </p>
  );
}

export { PullQuote, pullQuoteVariants, Legend, legendVariants, Cue, cueVariants };
