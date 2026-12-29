import * as React from "react";
import { cn } from "../src/utils";

export interface DragNumberProps extends Omit<React.ComponentProps<"div">, "onChange" | "defaultValue" | "children"> {
  label: string;
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Distance between two consecutive steps, in pixels. */
  spacing?: number;
  /** Emphasize every Nth tick. Set to 0 to disable emphasis. */
  majorEvery?: number;
  /** Values with a label below the tape. */
  labels?: number[];
  formatValue?: (value: number) => string;
  disabled?: boolean;
}

interface Gesture { id: number; x: number; position: number; value: number; lastX: number; time: number; velocity: number }
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const decimalPlaces = (value: number) => (String(value).split(".")[1] ?? "").length;
/** A smaller response beyond either end, rather than abruptly stopping. */
const rubber = (value: number, min: number, max: number) => value < min ? min - Math.sqrt(min - value) * 0.7 : value > max ? max + Math.sqrt(value - max) * 0.7 : value;

/** A numeric tape dragged or flicked horizontally. Arrow keys move by one step; Shift moves by ten. */
export function DragNumber({ label, value: controlled, defaultValue = 0, onValueChange, min = 0, max = 30, step = 1, spacing = 16, majorEvery = 5, labels = [], formatValue = (value) => String(value), disabled = false, className, ...props }: DragNumberProps) {
  const [internal, setInternal] = React.useState(() => clamp(defaultValue, min, max));
  const [position, setPosition] = React.useState(() => clamp(defaultValue, min, max));
  const [dragging, setDragging] = React.useState(false);
  const value = controlled ?? internal;
  const tape = React.useRef<HTMLDivElement>(null);
  const gesture = React.useRef<Gesture>(undefined);
  const animation = React.useRef<number>(undefined);
  const current = React.useRef(value);
  const options = React.useRef({ min, max, step, controlled, onValueChange });
  current.current = value;
  options.current = { min, max, step, controlled, onValueChange };
  const digits = Math.max(decimalPlaces(step), decimalPlaces(min));
  const round = React.useCallback((next: number) => {
    const rounded = Number((Math.round((next - min) / step) * step + min).toFixed(Math.min(12, digits + 2)));
    const result = clamp(rounded, min, max);
    const changed = result !== current.current;
    current.current = result;
    if (controlled === undefined && changed) setInternal(result);
    if (changed) options.current.onValueChange?.(result);
    return result;
  }, [digits, min, max, step, controlled]);
  const stop = React.useCallback(() => { if (animation.current !== undefined) cancelAnimationFrame(animation.current); animation.current = undefined; }, []);
  const glide = React.useCallback((target: number) => {
    stop();
    const result = round(target);
    const finish = (next: number) => {
      setPosition(next);
      if (next !== current.current) round(next);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { finish(result); return; }
    const from = position;
    const started = performance.now();
    const draw = (now: number) => {
      const progress = clamp((now - started) / 240, 0, 1);
      const eased = 1 - (1 - progress) ** 3;
      setPosition(from + (result - from) * eased);
      if (progress < 1) animation.current = requestAnimationFrame(draw);
      else { animation.current = undefined; finish(result); }
    };
    animation.current = requestAnimationFrame(draw);
  }, [position, round, stop]);

  React.useEffect(() => {
    if (dragging) return;
    stop();
    current.current = value;
    setPosition(clamp(value, min, max));
  }, [value, dragging, stop, min, max]);
  React.useEffect(() => () => { stop(); const active = gesture.current; if (active && tape.current?.hasPointerCapture(active.id)) tape.current.releasePointerCapture(active.id); }, [stop]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || dragging || event.button !== 0) return;
    event.preventDefault();
    stop();
    tape.current?.focus({ preventScroll: true });
    tape.current?.setPointerCapture(event.pointerId);
    gesture.current = { id: event.pointerId, x: event.clientX, position, value, lastX: event.clientX, time: event.timeStamp, velocity: 0 };
    setDragging(true);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    const elapsed = Math.max(1, event.timeStamp - active.time);
    active.velocity = active.velocity * 0.6 + ((event.clientX - active.lastX) / elapsed) * 0.4;
    active.time = event.timeStamp;
    active.lastX = event.clientX;
    const raw = active.position - (event.clientX - active.x) * step / spacing;
    setPosition(rubber(raw, min, max));
    round(raw);
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    gesture.current = undefined;
    setDragging(false);
    if (tape.current?.hasPointerCapture(event.pointerId)) tape.current.releasePointerCapture(event.pointerId);
    const held = event.timeStamp - active.time > 80;
    const coast = held ? 0 : -active.velocity * 150 * step / spacing;
    const from = active.position - (event.clientX - active.x) * step / spacing;
    glide(clamp(from + coast, min, max));
  };
  const onPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.id !== event.pointerId) return;
    const original = gesture.current.value;
    gesture.current = undefined;
    setDragging(false);
    if (tape.current?.hasPointerCapture(event.pointerId)) tape.current.releasePointerCapture(event.pointerId);
    if (original !== current.current) {
      const { controlled, onValueChange } = options.current;
      if (controlled === undefined) setInternal(original);
      onValueChange?.(original);
    }
    glide(original);
  };
  const onLostPointerCapture = () => {
    if (gesture.current) {
      const original = gesture.current.value;
      gesture.current = undefined;
      setDragging(false);
      const { controlled, onValueChange } = options.current;
      if (original !== current.current) {
        if (controlled === undefined) setInternal(original);
        onValueChange?.(original);
      }
      glide(original);
    }
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key === "Escape" && gesture.current) {
      event.preventDefault();
      const original = gesture.current.value;
      const pointerId = gesture.current.id;
      gesture.current = undefined;
      setDragging(false);
      if (tape.current?.hasPointerCapture(pointerId)) tape.current.releasePointerCapture(pointerId);
      const { controlled, onValueChange } = options.current;
      if (original !== current.current) {
        if (controlled === undefined) setInternal(original);
        onValueChange?.(original);
      }
      glide(original);
      return;
    }
    const distance = step * (event.shiftKey ? 10 : 1);
    const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? value + distance : event.key === "ArrowLeft" || event.key === "ArrowDown" ? value - distance : event.key === "Home" ? min : event.key === "End" ? max : undefined;
    if (next === undefined) return;
    event.preventDefault();
    glide(next);
  };

  const ticks = React.useMemo(() => {
    const length = Math.floor((max - min) / step) + 1;
    return Array.from({ length }, (_, index) => min + index * step);
  }, [max, min, step]);
  const marks = [...new Set([min, ...labels.filter((mark) => mark >= min && mark <= max), max])].sort((a, b) => a - b);
  const filled = clamp((position - min) * spacing / step, 0, (max - min) * spacing / step);
  const width = (max - min) * spacing / step;
  const tapeTicks = (accent: boolean) => <div aria-hidden className={cn("absolute inset-0", accent ? "text-ion-deep" : "text-outline-strong")}>
    {ticks.map((tick, index) => <span key={tick} className={cn("absolute bottom-6 w-px -translate-x-1/2 rounded-full bg-current", majorEvery > 0 && index % majorEvery === 0 ? "h-5" : "h-2.5")} style={{ left: (tick - min) * spacing / step }} />)}
  </div>;
  return <div data-slot="drag-number" data-state={dragging ? "dragging" : "idle"} className={cn("w-full min-w-0 select-none", disabled && "opacity-45", className)} {...props}>
    <div ref={tape} role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={formatValue(value)} aria-orientation="horizontal" aria-disabled={disabled} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onLostPointerCapture={onLostPointerCapture} onKeyDown={onKeyDown} className={cn("relative h-16 touch-pan-y overflow-hidden rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 [mask-image:linear-gradient(to_right,transparent,black_18%,black_82%,transparent)]", disabled ? "cursor-not-allowed" : dragging ? "cursor-grabbing" : "cursor-grab")}>
      <div aria-hidden className="absolute inset-y-0 left-1/2" style={{ width, transform: `translate3d(${-position * spacing / step}px,0,0)` }}>
        {tapeTicks(false)}
        <div className="absolute inset-0" style={{ clipPath: `inset(0 ${width - filled}px 0 -1px)` }}>{tapeTicks(true)}</div>
        {marks.map((mark) => <span key={mark} className={cn("typ-micro absolute bottom-0 -translate-x-1/2 whitespace-nowrap tabular-nums", Math.abs(mark - value) < step / 2 ? "typ-info" : "typ-hint")} style={{ left: (mark - min) * spacing / step }}>{formatValue(mark)}</span>)}
      </div>
      <span aria-hidden className="pointer-events-none absolute top-1 bottom-5 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-ion-deep" />
    </div>
    <output aria-live="off" className="typ-body-bold mt-1 block text-center tabular-nums">{formatValue(value)}</output>
  </div>;
}

