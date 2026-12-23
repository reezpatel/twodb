import { cva } from "class-variance-authority";
import { ArrowLeft, Minus, Plus, QrCode } from "lucide-react";
import * as React from "react";
import { cn } from "../../lib/utils";
import { IconButton } from "../ui/icon-button/icon-button";

/** Centered, padded page column used by every Repack screen. */
function RepackPage({ children }: { children: React.ReactNode }) {
  return <div data-slot="repack-page" className="mx-auto w-full max-w-8xl px-4 py-5 md:px-8 md:py-8">{children}</div>;
}

function RepackSpinner() {
  return (
    <div role="status" aria-label="Loading" className="flex justify-center py-16">
      <div className="size-6 animate-spin rounded-full border-2 border-outline border-t-ink" />
    </div>
  );
}

export interface HeaderCrumb {
  label: React.ReactNode;
  /** Hash/URL target; the last crumb is the current page and never links. */
  href?: string;
}

/** Header breadcrumb: optional back button, then `Parent / Parent / Current`. */
function HeaderCrumbs({ items, onBack }: { items: HeaderCrumb[]; onBack?: () => void }) {
  return (
    <nav aria-label="Breadcrumb" data-slot="header-crumbs" className="flex min-w-0 items-center gap-2 text-[13px] leading-none">
      {onBack ? (
        <IconButton label="Back" size="md" onClick={onBack}>
          <ArrowLeft strokeWidth={1.5} />
        </IconButton>
      ) : null}
      <ol className="flex min-w-0 items-center gap-2">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className={cn("flex items-center gap-2", last ? "min-w-0" : "shrink-0")}>
              {last ? (
                <h1 aria-current="page" className="truncate font-normal text-ink">
                  {c.label}
                </h1>
              ) : c.href ? (
                <a href={c.href} className="font-normal text-ink-muted hover:text-ink">
                  {c.label}
                </a>
              ) : (
                <span className="text-ink-muted">{c.label}</span>
              )}
              {!last ? <span className="text-ink-muted/50">/</span> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Titled bordered card section. */
function RepackSectionCard({ title, action, children }: { title: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section data-slot="section-card" className="rounded-[6px] border border-outline bg-card p-4 md:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold tracking-wider text-ink-muted uppercase">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Titled bordered card that holds `FormRow`s. */
function FormGroup({ title, children }: { title?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section data-slot="form-group" className="space-y-2">
      {title ? <h2 className="px-1 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{title}</h2> : null}
      <div className="@container overflow-hidden rounded-[6px] border border-outline bg-card">{children}</div>
    </section>
  );
}

/** Label (+ hint) left, control right; stacks on narrow containers. */
function FormRow({ label, hint, children }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-slot="form-row" className="grid gap-x-6 gap-y-2 px-4 py-3.5 @lg:grid-cols-[11rem_1fr]">
      <div className="pt-1.5">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        {hint ? <div className="mt-0.5 text-[12px] font-light text-ink-muted">{hint}</div> : null}
      </div>
      <div className="min-w-0 space-y-2">{children}</div>
    </div>
  );
}

const codeChipVariants = cva("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider", {
  variants: {
    tone: { default: "border-ink/15 bg-ink/[0.04] text-ink", muted: "border-outline text-ink-muted" },
    hideOnMobile: { true: "hidden sm:inline-flex", false: "" },
  },
  defaultVariants: { tone: "default", hideOnMobile: false },
});

/** Monospace label-code pill, e.g. [▣ K7Q-M2X]. */
function CodeChip({ code, tone, hideOnMobile }: { code: string | null | undefined; tone?: "default" | "muted"; hideOnMobile?: boolean }) {
  if (!code) return null;
  return (
    <span data-slot="code-chip" className={codeChipVariants({ tone, hideOnMobile })}>
      <QrCode className="size-3 opacity-60" />
      {code}
    </span>
  );
}

const qtyValueVariants = cva("font-semibold tabular-nums", {
  variants: { size: { sm: "text-sm", md: "text-base", lg: "text-2xl" }, low: { true: "text-destructive", false: "" } },
  defaultVariants: { size: "md", low: false },
});

export interface QtyStepperProps {
  /** Formatted quantity text. */
  display: string;
  quantity: number;
  unit: string;
  low?: boolean;
  size?: "sm" | "md" | "lg";
  onDelta: (d: number) => void;
}

/** −  12 pcs  + with big touch targets. */
function QtyStepper({ display, quantity, unit, low, size = "md", onDelta }: QtyStepperProps) {
  const btnSize = size === "sm" ? "md" : size === "lg" ? "xl" : "lg";
  return (
    <div data-slot="qty-stepper" className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <IconButton label="Remove one" variant="outline" size={btnSize} disabled={quantity <= 0} onClick={() => onDelta(-1)}>
        <Minus />
      </IconButton>
      <div className={cn("text-center leading-tight", size === "lg" ? "min-w-20" : "min-w-14")}>
        <div className={qtyValueVariants({ size, low })}>{display}</div>
        <div className="text-[10px] tracking-wider text-ink-muted uppercase">{unit}</div>
      </div>
      <IconButton label="Add one" variant="outline" size={btnSize} onClick={() => onDelta(1)}>
        <Plus />
      </IconButton>
    </div>
  );
}

export { RepackPage, RepackSpinner, HeaderCrumbs, RepackSectionCard, FormGroup, FormRow, CodeChip, QtyStepper };
