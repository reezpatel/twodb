import * as React from "react";
import { Button } from "../src/button";
import { Popover, PopoverContent, PopoverTrigger, type PopoverPlacement } from "../src/popover";
import { cn } from "../src/utils";

export interface ContextBreakdownItem {
  label: string;
  tokens: number;
}

export interface ContextMeterProps extends Omit<React.ComponentProps<"div">, "children"> {
  /** Total capacity of the window, budget, or other resource. */
  limit: number;
  /** Amount currently used. */
  used: number;
  /** An optional split of what is filling the window. */
  breakdown?: ContextBreakdownItem[];
  /** Fraction at which the ring turns amber. */
  warningAt?: number;
  /** Fraction at which the ring turns red. */
  dangerAt?: number;
  /** Position of the optional breakdown. */
  placement?: PopoverPlacement;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Accessible subject and headings. Defaults preserve the AI context-window use. */
  label?: string;
  breakdownLabel?: string;
  /** Formats values in the ring, description and breakdown. Defaults to compact token counts. */
  formatValue?: (value: number) => string;
  /** Show the percentage instead of the used/limit pair inside the ring label. */
  display?: "values" | "percent" | "total";
}

/** Compact token counts without losing precision at small thousands. */
export function formatContextTokens(tokens: number): string {
  const value = Math.max(0, Number.isFinite(tokens) ? tokens : 0);
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(Math.round(value));
}

/** Context-window consumption, with an optional breakdown on hover, click, or keyboard activation. */
export function ContextMeter({ limit, used, breakdown, warningAt = 0.8, dangerAt = 0.95, placement = "top-start", open, defaultOpen, onOpenChange, label = "Context window", breakdownLabel = "Context used", formatValue = formatContextTokens, display = "values", className, ...props }: ContextMeterProps) {
  const [hovered, setHovered] = React.useState(false);
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen ?? false);
  const fraction = limit > 0 && Number.isFinite(limit) ? Math.min(1, Math.max(0, (Number.isFinite(used) ? used : 0) / limit)) : 0;
  const percent = Math.round(fraction * 100);
  const state = fraction >= dangerAt ? "danger" : fraction >= warningAt ? "warning" : "normal";
  const hasBreakdown = Boolean(breakdown?.length);
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };
  const description = `${label} ${percent}% used, ${formatValue(used)} of ${formatValue(limit)}`;
  const value = <ContextMeterValue state={state} fraction={fraction} used={used} limit={limit} formatValue={formatValue} display={display} />;

  return (
    <div data-slot="context-meter" data-state={state} className={cn("relative inline-flex", className)} {...props}>
      {hasBreakdown ? <Popover open={open ?? (internalOpen || hovered)} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="quiet"
            size="xs"
            aria-label={description}
            className="gap-1.5 rounded-md px-1.5 py-1"
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
            onPointerLeave={() => { setHovered(false); setInternalOpen(false); }}
          >{value}</Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={`${label} breakdown`}
          placement={placement}
          size="sm"
          padding="sm"
          sideOffset={6}
          onOpenAutoFocus={(event) => { if (hovered) event.preventDefault(); }}
          className="animate-in duration-200 fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 motion-reduce:animate-none"
          onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
          onPointerLeave={() => { setHovered(false); setInternalOpen(false); }}
        >
          <div className="flex items-baseline justify-between gap-4 border-b border-outline px-1.5 pb-2">
            <p className="typ-caption-strong">{breakdownLabel}</p>
            <p className="typ-caption tabular-nums">{percent}%</p>
          </div>
          <ul className="mt-1 flex flex-col gap-0.5">
            {breakdown?.map((item, index) => <li key={`${item.label}-${index}`} className="flex items-baseline justify-between gap-4 rounded-sm px-1.5 py-1.5">
              <span className="typ-body-muted min-w-0 truncate" title={item.label}>{item.label}</span>
              <span className="typ-body shrink-0 tabular-nums">{formatValue(item.tokens)}</span>
            </li>)}
          </ul>
        </PopoverContent>
      </Popover> : <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(0, limit)} aria-valuenow={Math.max(0, used)} aria-valuetext={description} className="typ-body-muted inline-flex items-center gap-1.5 rounded-md px-1.5 py-1">{value}</div>}
    </div>
  );
}

function ContextMeterValue({ state, fraction, used, limit, formatValue, display }: { state: "normal" | "warning" | "danger"; fraction: number; used: number; limit: number; formatValue: (value: number) => string; display: "values" | "percent" | "total" }) {
  return <>
    <svg aria-hidden="true" className="size-4 shrink-0 -rotate-90" viewBox="0 0 32 32">
      <circle className="stroke-ink/15" cx={16} cy={16} fill="none" r={13} strokeWidth={3} />
      <circle
        className={cn("transition-[stroke-dasharray,stroke] duration-250 ease-out motion-reduce:transition-none", state === "danger" ? "stroke-destructive" : state === "warning" ? "stroke-warning" : "stroke-ink-muted")}
        cx={16}
        cy={16}
        fill="none"
        pathLength={1}
        r={13}
        strokeDasharray={`${fraction} ${1 - fraction}`}
        strokeLinecap="round"
        strokeWidth={3}
      />
    </svg>
    <span className="typ-body-bold whitespace-nowrap tabular-nums">{display === "percent" ? `${Math.round(fraction * 100)}%` : display === "total" ? formatValue(limit) : `${formatValue(used)}/${formatValue(limit)}`}</span>
  </>;
}

