import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const scrubberVariants = cva("relative w-full select-none", {
  variants: {
    tone: { neutral: "[--scrubber:var(--ink)] [--scrubber-soft:color-mix(in_oklab,var(--ink)_14%,transparent)]", accent: "[--scrubber:var(--ion-deep)] [--scrubber-soft:color-mix(in_oklab,var(--ion-deep)_14%,transparent)]", success: "[--scrubber:var(--success)] [--scrubber-soft:color-mix(in_oklab,var(--success)_14%,transparent)]", warning: "[--scrubber:var(--warning)] [--scrubber-soft:color-mix(in_oklab,var(--warning)_14%,transparent)]", danger: "[--scrubber:var(--destructive)] [--scrubber-soft:color-mix(in_oklab,var(--destructive)_14%,transparent)]" },
    size: { md: "", sm: "" },
  },
  defaultVariants: { tone: "accent", size: "md" },
});

export interface ScrubberProps extends Omit<React.ComponentProps<"div">, "onChange" | "defaultValue">, VariantProps<typeof scrubberVariants> {
  label: string;
  /** Controlled value. Omit to keep the value locally. */
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  /** Tick marks between the ends; zero hides them. */
  ticks?: number;
  disabled?: boolean;
  /** Shows the same tinted scale without editing, a handle, or slider semantics. */
  readOnly?: boolean;
  /** Optional content at the left, such as a budget total. Omit it to show the label. */
  startValue?: React.ReactNode;
  /** Replaces the decimal output, such as an amount or percentage. */
  displayValue?: React.ReactNode;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A compact value field that can be dragged horizontally or adjusted with arrow keys. Read-only is a tinted meter. */
export function Scrubber({ label, value: controlled, defaultValue = 0, onValueChange, min = 0, max = 1, step = 0.01, decimals = 2, ticks = 9, disabled = false, readOnly = false, startValue, displayValue, tone, size, className, ...props }: ScrubberProps) {
  const [internal, setInternal] = React.useState(clamp(defaultValue, min, max));
  const [dragging, setDragging] = React.useState(false);
  const [hovering, setHovering] = React.useState(false);
  const [hoverDevice, setHoverDevice] = React.useState(false);
  const track = React.useRef<HTMLDivElement>(null);
  const value = controlled ?? internal;
  const range = max - min;
  const percentage = range > 0 ? clamp(((value - min) / range) * 100, 0, 100) : 0;
  const active = !readOnly && (dragging || (hoverDevice && hovering));
  const setValue = React.useCallback((next: number) => {
    const stepped = Math.round((next - min) / step) * step + min;
    const fixed = Number(clamp(stepped, min, max).toFixed(Math.max(0, decimals + 2)));
    if (controlled === undefined) setInternal(fixed);
    onValueChange?.(fixed);
  }, [controlled, decimals, max, min, onValueChange, step]);
  const fromPointer = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect?.width) return value;
    return min + clamp((clientX - rect.left) / rect.width, 0, 1) * range;
  };
  React.useEffect(() => {
    const media = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setHoverDevice(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const tickCount = Math.max(0, Math.floor(ticks));
  return (
    <div data-slot="scrubber" data-state={dragging ? "dragging" : active ? "hover" : "idle"} className={cn(scrubberVariants({ tone, size }), className)} {...props}>
      <div
        ref={track}
        role={readOnly ? "meter" : "slider"}
        tabIndex={readOnly || disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(decimals))}
        aria-valuetext={displayValue === undefined ? value.toFixed(decimals) : typeof displayValue === "string" || typeof displayValue === "number" ? String(displayValue) : value.toFixed(decimals)}
        aria-disabled={!readOnly && disabled ? true : undefined}
        onMouseEnter={() => !readOnly && setHovering(true)}
        onMouseLeave={() => setHovering(false)}
        onPointerDown={(event) => {
          if (readOnly || disabled || event.button !== 0) return;
          event.preventDefault();
          track.current?.setPointerCapture(event.pointerId);
          setDragging(true);
          setValue(fromPointer(event.clientX));
        }}
        onPointerMove={(event) => { if (dragging) setValue(fromPointer(event.clientX)); }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onLostPointerCapture={() => setDragging(false)}
        onKeyDown={(event) => {
          if (readOnly || disabled) return;
          const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? value + step : event.key === "ArrowLeft" || event.key === "ArrowDown" ? value - step : event.key === "Home" ? min : event.key === "End" ? max : undefined;
          if (next === undefined) return;
          event.preventDefault();
          setValue(next);
        }}
        className={cn("relative overflow-hidden rounded-lg border border-outline bg-(--scrubber-soft)", size === "sm" ? "h-7" : "h-9", readOnly ? "cursor-default" : "cursor-ew-resize touch-none outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-45")}
      >
        <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 left-0 rounded-lg bg-(--scrubber)/60", !dragging && "transition-[width] duration-150 ease-out motion-reduce:transition-none")} style={{ width: `${percentage}%` }} />
        {tickCount > 0 ? <span aria-hidden className="typ-body pointer-events-none absolute inset-0">{Array.from({ length: tickCount }, (_, index) => {
          const position = ((index + 1) / (tickCount + 1)) * 100;
          return <span key={position} className="typ-body absolute top-1/2 h-1.5 w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink/20" style={{ left: `${position}%` }} />;
        })}</span> : null}
        {!readOnly ? <span aria-hidden className={cn("pointer-events-none absolute top-1/2 z-[3] -translate-x-1/2 -translate-y-1/2", !dragging && "transition-[left] duration-150 ease-out motion-reduce:transition-none")} style={{ left: `${percentage}%` }}>
          <span className={cn("block h-[22px] w-1 origin-center rounded-full bg-(--scrubber) transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none", active ? "scale-100 opacity-90" : "scale-75 opacity-45")} />
        </span> : null}
        <span className="typ-caption-strong pointer-events-none absolute top-1/2 left-3 z-[4] -translate-y-1/2 whitespace-nowrap tabular-nums" style={{ color: tone === "neutral" ? "var(--paper)" : "color-mix(in oklab, var(--scrubber) 35%, black)" }}>{startValue ?? label}</span>
        <output aria-hidden className="typ-body pointer-events-none absolute top-1/2 right-2.5 z-[4] -translate-y-1/2 tabular-nums">{displayValue ?? value.toFixed(decimals)}</output>
      </div>
    </div>
  );
}

