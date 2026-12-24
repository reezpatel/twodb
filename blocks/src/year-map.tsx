import * as React from "react";
import { safeColor } from "./colors";
import { cn } from "./utils";

export interface YearMapProps {
  /** Everything it shows, in a sentence, for those who cannot see it. */
  label: string;
  /** Columns of 7 days. `null` where there is none. */
  weeks: ({ id: string; /** How much of it was done, from 0 to 1. */ part: number; title: string } | null)[][];
  months: { week: number; name: string }[];
  color: string;
}

/** A small square for each day of a year. */
export function YearMap({ label, weeks, months, color }: YearMapProps) {
  const box = React.useRef<HTMLDivElement>(null);
  // The newest days are the most interesting.
  React.useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth;
  }, [weeks.length]);
  const c = safeColor(color);
  return (
    <div ref={box} role="region" aria-label="Map of the year" tabIndex={0} data-slot="year-map" className="max-w-full overflow-x-auto pb-1 font-sans outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
      <div role="img" aria-label={label} className="w-max">
        <div className="relative h-4">
          {months.map((m) => (
            <span key={m.week} className="absolute text-[10px] leading-4 text-ink-muted" style={{ left: m.week * 13 }}>
              {m.name}
            </span>
          ))}
        </div>
        <div className="flex gap-0.5">
          {weeks.map((w, i) => (
            <span key={i} className="flex flex-col gap-0.5">
              {w.map((d, n) => (
                <span
                  key={d?.id ?? n}
                  title={d?.title}
                  data-part={d ? d.part : undefined}
                  className={cn("size-[11px] rounded-[2px]", d && !d.part && "bg-ink/[0.08]")}
                  style={d?.part ? { background: `color-mix(in oklab, ${c} ${Math.round(35 + 65 * Math.min(1, d.part))}%, var(--paper))` } : undefined}
                />
              ))}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface CountButtonProps {
  /** What is counted, for screen readers. */
  label: string;
  count: number;
  target: number;
  color: string;
  /** Without it, it can only be read. */
  onAdd?: () => void;
  size?: "sm" | "lg";
  /** Above the number in a row of days, such as `Mon`. */
  top?: string;
}
/** How often something was done; pressing it adds one. */
export function CountButton({ label, count, target, color, onAdd, size = "lg", top }: CountButtonProps) {
  const part = Math.min(1, count / Math.max(1, target));
  const c = safeColor(color);
  return (
    <button
      type="button"
      data-slot="count-button"
      aria-label={`${label}: ${count} of ${target}`}
      disabled={!onAdd}
      onClick={onAdd}
      className="flex shrink-0 flex-col items-center gap-1 rounded-[8px] font-sans outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:cursor-default"
    >
      {top ? <span className="text-[11px] leading-4 text-ink-muted">{top}</span> : null}
      <span
        className={cn("flex items-center justify-center rounded-full text-ink tabular-nums", size === "lg" ? "size-12 text-[13px]" : "size-8 text-[11px]")}
        style={{ background: `radial-gradient(closest-side, ${part >= 1 ? `color-mix(in oklab, ${c} 35%, var(--paper))` : "var(--card)"} 82%, transparent 84%), conic-gradient(${c} ${part * 360}deg, color-mix(in oklab, var(--ink) 15%, transparent) 0)` }}
      >
        {target > 1 && size === "lg" ? `${count}/${target}` : count || "–"}
      </span>
    </button>
  );
}
