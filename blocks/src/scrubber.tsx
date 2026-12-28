import * as React from "react";
import { cn } from "./utils";

export interface ScrubberProps extends Omit<React.ComponentProps<"div">, "onChange" | "defaultValue"> {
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
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A compact value field that can be dragged horizontally or adjusted with arrow keys. */
export function Scrubber({ label, value: controlled, defaultValue = 0, onValueChange, min = 0, max = 1, step = 0.01, decimals = 2, ticks = 9, disabled = false, className, ...props }: ScrubberProps) {
  const [internal, setInternal] = React.useState(clamp(defaultValue, min, max));
  const [dragging, setDragging] = React.useState(false);
  const [hovering, setHovering] = React.useState(false);
  const [hoverDevice, setHoverDevice] = React.useState(false);
  const track = React.useRef<HTMLDivElement>(null);
  const value = controlled ?? internal;
  const range = max - min;
  const percentage = range > 0 ? clamp(((value - min) / range) * 100, 0, 100) : 0;
  const active = dragging || (hoverDevice && hovering);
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
    <div data-slot="scrubber" data-state={dragging ? "dragging" : active ? "hover" : "idle"} className={cn("relative w-full select-none", className)} {...props}>
      <div
        ref={track}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(decimals))}
        aria-valuetext={value.toFixed(decimals)}
        aria-disabled={disabled}
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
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
          if (disabled) return;
          const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? value + step : event.key === "ArrowLeft" || event.key === "ArrowDown" ? value - step : event.key === "Home" ? min : event.key === "End" ? max : undefined;
          if (next === undefined) return;
          event.preventDefault();
          setValue(next);
        }}
        className="relative h-9 cursor-ew-resize touch-none overflow-hidden rounded-lg border border-outline bg-elevation-3 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
      >
        <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 left-0 rounded-lg bg-ion-deep/15", !dragging && "transition-[width] duration-150 ease-out motion-reduce:transition-none")} style={{ width: `${percentage}%` }} />
        {tickCount > 0 ? <span aria-hidden className="typ-body pointer-events-none absolute inset-0">{Array.from({ length: tickCount }, (_, index) => {
          const position = ((index + 1) / (tickCount + 1)) * 100;
          return <span key={position} className="typ-body absolute top-1/2 h-1.5 w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink/20" style={{ left: `${position}%` }} />;
        })}</span> : null}
        <span aria-hidden className={cn("pointer-events-none absolute top-1/2 z-[3] -translate-x-1/2 -translate-y-1/2", !dragging && "transition-[left] duration-150 ease-out motion-reduce:transition-none")} style={{ left: `${percentage}%` }}>
          <span className={cn("block h-[22px] w-1 origin-center rounded-full bg-ion-deep transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none", active ? "scale-100 opacity-90" : "scale-75 opacity-45")} />
        </span>
        <span className="typ-body-bold pointer-events-none absolute top-1/2 left-3 z-[4] -translate-y-1/2 whitespace-nowrap">{label}</span>
        <output aria-hidden className="typ-code pointer-events-none absolute top-1/2 right-2.5 z-[4] -translate-y-1/2 tabular-nums">{value.toFixed(decimals)}</output>
      </div>
    </div>
  );
}

