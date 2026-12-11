import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../ui/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { cn } from "../../lib/utils";

/* ───────────── Page chrome ───────────── */

const pageBodyVariants = cva("mx-auto w-full px-6 py-8", {
  variants: { width: { default: "max-w-5xl", wide: "max-w-7xl" } },
  defaultVariants: { width: "default" },
});

/** Centered page container for fincal screens. */
export function FincalPageBody({ width, children }: VariantProps<typeof pageBodyVariants> & { children: React.ReactNode }) {
  return <div data-slot="fincal-page-body" className={pageBodyVariants({ width })}>{children}</div>;
}

export interface FincalPageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

/** Page title + subtitle with right-aligned actions. */
export function FincalPageHeader({ title, subtitle, actions }: FincalPageHeaderProps) {
  return (
    <div data-slot="fincal-page-header" className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-ink">{title}</h1>
        {subtitle ? <p className="text-sm text-ink-muted">{subtitle}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

/** Centered loading placeholder. */
export function FincalLoading({ label = "Loading…" }: { label?: string }) {
  return <div className="p-6 text-sm text-ink-muted">{label}</div>;
}

/* ───────────── Cards ───────────── */

const sectionVariants = cva("rounded-md border border-outline bg-card p-4", {
  variants: {
    span: { one: "", wide: "lg:col-span-2" },
    spaced: { true: "mb-4", false: "" },
  },
  defaultVariants: { span: "one", spaced: false },
});

export interface SectionCardProps extends VariantProps<typeof sectionVariants> {
  title?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** Titled bordered card section. */
export function SectionCard({ title, actions, span, spaced, children, className }: SectionCardProps) {
  return (
    <section data-slot="section-card" className={cn(sectionVariants({ span, spaced }), className)}>
      {title || actions ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const statValueVariants = cva("mt-1 text-2xl font-semibold tabular-nums", {
  variants: { tone: { none: "", good: "text-success", bad: "text-destructive", muted: "" } },
  defaultVariants: { tone: "none" },
});

export interface StatCardProps extends VariantProps<typeof statValueVariants> {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
}

/** Big-number tile. */
export function StatCard({ label, value, sub, tone }: StatCardProps) {
  return (
    <div data-slot="stat-card" className="rounded-md border border-outline bg-card p-4">
      <div className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</div>
      <div className={statValueVariants({ tone })}>{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-ink-muted">{sub}</div> : null}
    </div>
  );
}

/* ───────────── Meter / dot / amount ───────────── */

const meterVariants = cva("overflow-hidden rounded-full bg-paper-grid", {
  variants: {
    offset: { none: "", xs: "mt-1", sm: "mt-1.5", md: "mt-2", lg: "mt-3" },
    span: { full: "w-full", compact: "ml-auto w-24", narrow: "w-full max-w-xs" },
    thickness: { sm: "h-1.5", md: "h-2" },
  },
  defaultVariants: { offset: "none", span: "full", thickness: "md" },
});

export interface MeterBarProps extends VariantProps<typeof meterVariants> {
  /** 0–100 (clamped). */
  pct: number;
  /** Fill colour (data-driven, e.g. a category colour). */
  color?: string;
  /** Paint the bar red (over budget / limit). */
  over?: boolean;
}

/** Horizontal usage bar with a data-driven fill colour. */
export function MeterBar({ pct, color = "var(--color-ion-deep, #6366f1)", over = false, offset, span, thickness }: MeterBarProps) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div data-slot="meter-bar" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className={meterVariants({ offset, span, thickness })}>
      <div className="h-full rounded-full transition-all" style={{ width: `${v}%`, background: over ? "#ef4444" : color }} />
    </div>
  );
}

/** Small round colour marker for a category / account. */
export function ColorDot({ color, size = 10 }: { color: string; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: color }} />;
}

const amountVariants = cva("tabular-nums", {
  variants: { tone: { none: "", positive: "text-success", negative: "text-destructive", muted: "text-ink-muted" } },
  defaultVariants: { tone: "none" },
});

/** Money text coloured by sign / kind. */
export function AmountText({ tone, children }: VariantProps<typeof amountVariants> & { children: React.ReactNode }) {
  return <span className={amountVariants({ tone })}>{children}</span>;
}

/** Tone for a signed number: positive → green, negative → red. */
export const signTone = (n: number): "positive" | "negative" | "none" => (n > 0 ? "positive" : n < 0 ? "negative" : "none");

/* ───────────── Inputs ───────────── */

const swatchBtn = cva("size-6 rounded-full ring-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { selected: { true: "ring-2 ring-ink", false: "" } },
  defaultVariants: { selected: false },
});

/** Row of selectable colour dots. */
export function ColorPalette({ colors, value, onChange }: { colors: readonly string[]; value: string; onChange: (c: string) => void }) {
  return (
    <div data-slot="color-palette" className="flex flex-wrap gap-2">
      {colors.map((c) => (
        <button key={c} type="button" aria-label={c} aria-pressed={value === c} onClick={() => onChange(c)} className={swatchBtn({ selected: value === c })} style={{ background: c }} />
      ))}
    </div>
  );
}

/** Colour dot that opens the native colour picker. */
export function ColorDotInput({ value, onChange, size = 16, label = "Colour" }: { value: string; onChange: (c: string) => void; size?: number; label?: string }) {
  return (
    <label data-slot="color-dot-input" className="relative cursor-pointer">
      <ColorDot color={value} size={size} />
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={label} />
    </label>
  );
}

/** "‹ Month ›" stepper with a middle "jump to today" button. */
export function MonthNav({ label, onPrev, onNext, onToday, nextDisabled }: { label: string; onPrev: () => void; onNext: () => void; onToday: () => void; nextDisabled?: boolean }) {
  return (
    <div data-slot="month-nav" className="flex items-center rounded-md border border-outline">
      <Button variant="ghost" size="sm" onClick={onPrev} aria-label="Previous month">
        <ChevronLeft />
      </Button>
      <Button variant="subtle" size="xs" className="px-2 text-sm" onClick={onToday}>
        {label}
      </Button>
      <Button variant="ghost" size="sm" onClick={onNext} disabled={nextDisabled} aria-label="Next month">
        <ChevronRight />
      </Button>
    </div>
  );
}

const pillNavVariants = cva("rounded-full border px-3 py-1 text-sm", {
  variants: {
    selected: {
      true: "border-outline bg-stone font-medium",
      false: "border-transparent text-ink-muted hover:bg-paper-grid",
    },
  },
  defaultVariants: { selected: false },
});

export interface FincalPillNavProps {
  options: readonly { value: string; label: React.ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  trailing?: React.ReactNode;
}

/** Compact single-select navigation pills used by calculators and asset groups. */
export function FincalPillNav({ options, value, onChange, trailing }: FincalPillNavProps) {
  return (
    <div data-slot="fincal-pill-nav" className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <Button
          key={option.value}
          variant="ghost"
          className={pillNavVariants({ selected: option.value === value })}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
      {trailing}
    </div>
  );
}

/* ───────────── Lists ───────────── */

export interface ActivityRowData {
  id: string;
  dateLabel: string;
  label: string;
  amount: string;
  tone?: "positive" | "negative" | "none";
  removable?: boolean;
}

/** Compact dated ledger list (contributions, envelope movements) with optional remove. */
export function ActivityList({ rows, emptyLabel, onRemove }: { rows: ActivityRowData[]; emptyLabel: string; onRemove: (id: string) => void }) {
  return (
    <ul data-slot="activity-list" className="mt-3 divide-y divide-outline border-t border-outline text-xs">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-2 py-1.5">
          <span className="w-16 text-ink-muted">{r.dateLabel}</span>
          <span className="flex-1 truncate">{r.label}</span>
          <AmountText tone={r.tone}>{r.amount}</AmountText>
          {r.removable === false ? (
            <span className="w-6" />
          ) : (
            <IconButton label="Remove" variant="ghost" size="sm" className="w-2 hover:bg-transparent hover:text-destructive" onClick={() => onRemove(r.id)}>
              <span aria-hidden className="text-sm leading-none">×</span>
            </IconButton>
          )}
        </li>
      ))}
      {!rows.length ? <li className="py-2 text-ink-muted">{emptyLabel}</li> : null}
    </ul>
  );
}
