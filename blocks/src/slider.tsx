import * as React from "react";
import {
  SLIDER_SIZES,
  sliderActiveClip,
  sliderClamp,
  sliderClosestThumb,
  sliderConstrainValue,
  sliderNormalizeValues,
  sliderThumbPositions,
  sliderTickActive,
  sliderTicks,
  sliderTrackSegments,
  sliderValueFromPointer,
  type SliderSize,
} from "./slider-utils";
import { cn } from "./utils";

export type { SliderSize } from "./slider-utils";
export interface SliderProps extends Omit<React.ComponentProps<"div">, "defaultValue" | "onChange"> {
  /** One value for a single handle, two for a range. */
  value?: number[];
  defaultValue?: number[];
  onValueChange?: (value: number[]) => void;
  min?: number;
  max?: number;
  /** Zero is continuous. Positive steps also render discrete track ticks. */
  step?: number;
  size?: SliderSize;
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  /** Show the value while dragging, hovering, or using the keyboard. */
  showTooltip?: boolean;
  formatLabel?: (value: number) => string;
  disabled?: boolean;
  minSeparation?: number;
  /** Fill between the range midpoint and one handle. */
  centered?: boolean;
  /** Accessible name for one thumb or prefix for range thumbs. */
  label?: string;
  "aria-label"?: string;
  ref?: React.Ref<HTMLDivElement>;
}

const standardEase = "cubic-bezier(0.2, 0, 0, 1)";
const springEase = "cubic-bezier(0.175, 0.885, 0.32, 1.275)";

/** Expressive segmented track, with scalar-like convenience through a one-item value array. */
export function Slider({
  value,
  defaultValue,
  onValueChange,
  min: minProp = 0,
  max: maxProp = 100,
  step = 1,
  size = "default",
  startIcon,
  endIcon,
  showTooltip = false,
  formatLabel = (item) => String(item),
  disabled = false,
  minSeparation = 0,
  centered = false,
  label,
  "aria-label": ariaLabel,
  className,
  onPointerDown: onPointerDownProp,
  onPointerMove: onPointerMoveProp,
  onPointerUp: onPointerUpProp,
  onPointerCancel: onPointerCancelProp,
  onLostPointerCapture,
  ref,
  ...props
}: SliderProps) {
  const min = Math.min(minProp, maxProp);
  const max = Math.max(minProp, maxProp);
  const id = React.useId();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const trackRef = React.useRef<HTMLDivElement>(null);
  const thumbs = React.useRef<(HTMLDivElement | null)[]>([]);
  const [localValues, setLocalValues] = React.useState<number[]>(() => sliderNormalizeValues(defaultValue ?? [min], min, max, step, minSeparation));
  const [previousRange, setPreviousRange] = React.useState({ min, max, step, minSeparation });
  if (previousRange.min !== min || previousRange.max !== max || previousRange.step !== step || previousRange.minSeparation !== minSeparation) {
    setPreviousRange({ min, max, step, minSeparation });
    setLocalValues(sliderNormalizeValues(localValues, min, max, step, minSeparation));
  }
  const [draggingIndex, setDraggingIndex] = React.useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = React.useState<number | null>(null);
  const [hoveredIndex, setHoveredIndex] = React.useState<number | null>(null);
  const [trackWidth, setTrackWidth] = React.useState(0);
  const [reducedMotion, setReducedMotion] = React.useState(false);
  const [reducedReady, setReducedReady] = React.useState(false);
  const values = React.useMemo(() => sliderNormalizeValues(value ?? localValues, min, max, step, minSeparation), [value, localValues, min, max, step, minSeparation]);
  const current = SLIDER_SIZES[size];
  const transition = !reducedReady || reducedMotion ? "none" : undefined;
  const pointerId = React.useRef<number | null>(null);
  const dragIndex = React.useRef<number | null>(null);
  const valuesRef = React.useRef(values);
  valuesRef.current = values;
  const currentValues = React.useRef(values);
  currentValues.current = values;
  const positions = sliderThumbPositions(values, min, max, trackWidth, draggingIndex);
  const segments = sliderTrackSegments(values, positions, centered, draggingIndex);
  const ticks = sliderTicks(min, max, step);
  const icons = Boolean(startIcon || endIcon);

  const setRef = (node: HTMLDivElement | null) => {
    containerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };
  React.useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const observer = new ResizeObserver(([entry]) => setTrackWidth(entry?.contentRect.width ?? 0));
    observer.observe(track);
    setTrackWidth(track.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    setReducedReady(true);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const update = (index: number, next: number) => {
    const currentValuesCopy = [...currentValues.current];
    currentValuesCopy[index] = sliderConstrainValue(currentValuesCopy, index, next, min, max, step, minSeparation);
    if (currentValuesCopy.every((item, itemIndex) => item === currentValues.current[itemIndex])) return;
    currentValues.current = currentValuesCopy;
    setLocalValues(currentValuesCopy);
    onValueChange?.(currentValuesCopy);
  };
  const eventValue = (event: React.PointerEvent) => {
    const rect = trackRef.current?.getBoundingClientRect();
    return rect ? sliderValueFromPointer(event.clientX, rect.left, rect.width, min, max, step) : min;
  };
  const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    onPointerDownProp?.(event);
    if (event.defaultPrevented || disabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    const thumb = (event.target as HTMLElement).closest<HTMLElement>("[data-slider-thumb]");
    const requested = thumb ? Number(thumb.dataset.sliderThumb) : sliderClosestThumb(values, eventValue(event));
    const valueAtPointer = eventValue(event);
    let index = requested;
    if (!thumb && values.length > 1 && values[0] === values[1]) index = valueAtPointer < values[0]! ? 0 : 1;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerId.current = event.pointerId;
    dragIndex.current = index;
    setDraggingIndex(index);
    setFocusedIndex(index);
    thumbs.current[index]?.focus({ preventScroll: true });
    if (!thumb) update(index, valueAtPointer);
  };
  const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    onPointerMoveProp?.(event);
    if (dragIndex.current === null || pointerId.current !== event.pointerId || disabled) return;
    const next = eventValue(event);
    let index = dragIndex.current;
    // Coincident range handles separate in the direction of the drag rather than trapping one another.
    const latest = valuesRef.current;
    if (latest.length > 1 && latest[0] === latest[1]) {
      if (next < latest[0]!) index = 0;
      else if (next > latest[1]!) index = 1;
      if (index !== dragIndex.current) {
        dragIndex.current = index;
        setDraggingIndex(index);
        setFocusedIndex(index);
        thumbs.current[index]?.focus({ preventScroll: true });
      }
    }
    update(index, next);
  };
  const finishPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerId.current !== event.pointerId) return;
    pointerId.current = null;
    dragIndex.current = null;
    setDraggingIndex(null);
    if (event.type !== "lostpointercapture" && containerRef.current?.hasPointerCapture(event.pointerId)) containerRef.current.releasePointerCapture(event.pointerId);
  };
  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
    if (disabled) return;
    const original = values[index] ?? min;
    const small = step > 0 ? step : (max - min) / 100;
    const large = Math.max(small, (max - min) / 10);
    let next: number;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next = original + (event.shiftKey ? large : small);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = original - (event.shiftKey ? large : small);
    else if (event.key === "PageUp") next = original + large;
    else if (event.key === "PageDown") next = original - large;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    else return;
    event.preventDefault();
    update(index, next);
  };
  const icon = (content: React.ReactNode) => content ? <span aria-hidden className="flex size-5 shrink-0 items-center justify-center [&_svg]:size-full">{content}</span> : null;
  const iconLayer = (inverted: boolean) => (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 flex items-center justify-between", inverted ? "z-20 typ-body-bold-inverse" : "z-0 [&_svg]:text-ink", reducedMotion ? "" : "transition-[clip-path] duration-300")}
      style={{
        paddingInline: current.iconPadding,
        clipPath: inverted ? `polygon(${sliderActiveClip(segments)})` : undefined,
        transitionTimingFunction: springEase,
        transition,
      }}
    >{icon(startIcon)}{icon(endIcon)}</div>
  );

  return (
    <div
      {...props}
      ref={setRef}
      data-slot="slider"
      data-size={size}
      data-disabled={disabled || undefined}
      data-dragging={draggingIndex !== null || undefined}
      className={cn("group relative flex w-full touch-none items-center select-none", disabled && "pointer-events-none opacity-50", className)}
      style={{ height: current.thumb, ...props.style }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={(event) => { onPointerUpProp?.(event); finishPointer(event); }}
      onPointerCancel={(event) => { onPointerCancelProp?.(event); finishPointer(event); }}
      onLostPointerCapture={(event) => { onLostPointerCapture?.(event); finishPointer(event); }}
    >
      <div className="relative flex size-full items-center" style={{ paddingInline: current.thumb / 2 }}>
        <div ref={trackRef} data-slider-track className="relative w-full" style={{ height: current.track }}>
          {segments.map((segment, index) => {
            if (segment.start === segment.end) return null;
            const first = segment.start === 0;
            const last = segment.end === 100;
            return (
              <div key={index} data-slider-segment={segment.active ? "active" : "inactive"} className="absolute inset-y-0" style={{ left: `${segment.start}%`, right: `${100 - segment.end}%` }}>
                <div
                  className={cn("absolute inset-y-0 overflow-hidden", segment.active ? "z-10 bg-ink" : "z-0 bg-elevation-4")}
                  style={{
                    left: segment.leftGap,
                    right: segment.rightGap,
                    borderTopLeftRadius: first ? current.outer : current.inner,
                    borderBottomLeftRadius: first ? current.outer : current.inner,
                    borderTopRightRadius: last ? current.outer : current.inner,
                    borderBottomRightRadius: last ? current.inner : current.inner,
                    transition: transition ?? `left 300ms ${springEase}, right 300ms ${springEase}, border-radius 300ms ${standardEase}`,
                  }}
                >
                  {last && !segment.active && !endIcon && step === 0 ? <span aria-hidden className="absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-ink/40" style={{ right: current.dotInset }} /> : null}
                </div>
              </div>
            );
          })}
          {ticks.map((tick) => {
            const percent = sliderClamp((tick - min) / Math.max(1e-10, max - min) * 100, 0, 100);
            const hidden = values.some((item) => Math.abs(percent - (item - min) / Math.max(1e-10, max - min) * 100) < 3.5) || (centered && Math.abs(percent - 50) < 3.5);
            if (hidden) return null;
            const offset = tick === min ? current.outer / 1.5 : tick === max ? -current.outer / 1.5 : 0;
            return <span key={tick} aria-hidden data-slider-tick={tick} className={cn("absolute top-1/2 z-20 size-1.5 -translate-1/2 rounded-full", reducedMotion ? "" : "transition-colors", sliderTickActive(tick, values, centered, min, max) ? "bg-paper" : "bg-ink/40")} style={{ left: `calc(${percent}% + ${offset}px)` }} />;
          })}
          {icons ? <>{iconLayer(false)}{iconLayer(true)}</> : null}
          {values.map((item, index) => {
            const active = draggingIndex === index;
            const hovered = hoveredIndex === index;
            const focused = focusedIndex === index;
            const shown = showTooltip && (active || focused);
            const lower = index === 0 ? min : values[index - 1]! + minSeparation;
            const upper = index === values.length - 1 ? max : values[index + 1]! - minSeparation;
            return (
              <div
                key={index}
                ref={(node) => { thumbs.current[index] = node; }}
                id={`${id}-${index}`}
                data-slider-thumb={index}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={values.length > 1 ? `${label ?? ariaLabel ?? "Range"} ${index === 0 ? "minimum" : "maximum"}` : label ?? ariaLabel ?? "Value"}
                aria-valuemin={lower}
                aria-valuemax={upper}
                aria-valuenow={item}
                aria-valuetext={formatLabel(item)}
                aria-disabled={disabled}
                onFocus={() => setFocusedIndex(index)}
                onBlur={() => setFocusedIndex(null)}
                onPointerEnter={() => setHoveredIndex(index)}
                onPointerLeave={() => setHoveredIndex(null)}
                onKeyDown={(event) => keyDown(event, index)}
                className="group/thumb absolute top-1/2 z-30 flex -translate-1/2 cursor-grab items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 active:cursor-grabbing"
                style={{ left: `${positions[index]}%`, width: current.thumb, height: current.thumb }}
              >
                <span aria-hidden className={cn("pointer-events-none absolute top-1/2 left-1/2 size-10 -translate-1/2 rounded-full bg-ink", reducedMotion ? "" : "transition-all duration-200", active ? "scale-100 opacity-10" : hovered ? "scale-100 opacity-[0.08]" : focused ? "scale-100 opacity-10" : "scale-50 opacity-0")} />
                <span aria-hidden data-slider-handle className="rounded-full bg-ink shadow-sm" style={{ height: current.handle, width: active ? 2 : 4, transition: transition ?? `width ${active ? "100ms linear" : `250ms ${standardEase}`}` }} />
                {showTooltip ? (
                  <span
                    data-slider-tooltip
                    className={cn("typ-body-bold-inverse pointer-events-none absolute bottom-full mb-2 flex h-9 min-w-11 origin-bottom items-center justify-center rounded-full bg-ink px-3 shadow-lg", reducedMotion ? "" : "transition-all", shown ? "translate-y-0 scale-100 opacity-100" : "translate-y-4 scale-50 opacity-0")}
                    style={{ transitionDuration: active ? "83ms" : "117ms", transitionTimingFunction: active ? standardEase : "cubic-bezier(0.3, 0, 1, 1)" }}
                  >{formatLabel(item)}</span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
