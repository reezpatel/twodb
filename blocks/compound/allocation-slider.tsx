import * as React from "react";
import { Lock, LockOpen } from "lucide-react";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { cn } from "../src/utils";
import { allocationRange, allocationReceivers, allocationSum, equalizeAllocation, normalizeAllocations, sameAllocations, shiftAllocation, type AllocationMode, type AllocationSegment } from "../src/allocation";
export type { AllocationMode, AllocationSegment, AllocationTone } from "../src/allocation";

export interface AllocationSliderProps extends Omit<React.ComponentProps<"div">, "title" | "defaultValue" | "onChange" | "onReset"> {
  segments: AllocationSegment[];
  value?: number[];
  defaultValue?: number[];
  onValueChange?: (values: number[]) => void;
  onValueCommit?: (values: number[]) => void;
  lockedIds?: string[];
  onLockedChange?: (id: string, locked: boolean) => void;
  step?: number;
  total?: number;
  formatAmount?: (amount: number) => string;
  title?: React.ReactNode;
  showLegend?: boolean;
  showReset?: boolean;
  resetLabel?: React.ReactNode;
  onReset?: () => void;
  equalizeOnDoubleClick?: boolean;
  onInteractionStart?: (event: React.SyntheticEvent) => void;
  mode?: AllocationMode;
}
const tones = ["info", "success", "warning", "ion", "transmute"];
const defaultFormat = (amount: number) => amount.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Split 100% among segments using draggable dividers, keyboard controls, and optional locks. */
export function AllocationSlider({ segments, value, defaultValue, onValueChange, onValueCommit, lockedIds, onLockedChange, step = 1, total, formatAmount = defaultFormat, title, showLegend = true, showReset = true, resetLabel = "Reset", onReset, equalizeOnDoubleClick = true, onInteractionStart, mode = "editable", "aria-label": ariaLabel = "Allocation", className, ...props }: AllocationSliderProps) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const editable = mode === "editable";
  const [localLocked, setLocalLocked] = React.useState(() => segments.filter((segment) => segment.locked).map((segment) => segment.id));
  const locked = lockedIds ?? localLocked;
  const normalize = React.useCallback((next: number[] | undefined) => normalizeAllocations(next, segments, safeStep, locked), [segments, safeStep, locked]);
  const [localValue, setLocalValue] = React.useState(() => normalize(defaultValue ?? value));
  const values = React.useMemo(() => normalize(value ?? localValue), [normalize, value, localValue]);
  React.useEffect(() => {
    const corrected = normalize(value ?? localValue);
    if (value === undefined && !sameAllocations(corrected, localValue)) setLocalValue(corrected);
  }, [value, localValue, normalize]);
  const initial = React.useRef<{ values: number[]; locked: string[] } | null>(null);
  if (!initial.current) initial.current = { values, locked: [...locked] };
  const cumulative = values.map((_, index) => allocationSum(values.slice(0, index + 1)));
  const track = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ index: number; pointerId: number; start: number[]; left: number; width: number } | null>(null);
  const [dragging, setDragging] = React.useState(-1);
  const [focused, setFocused] = React.useState(-1);
  const [trackWidth, setTrackWidth] = React.useState(0);
  const [announce, setAnnounce] = React.useState("");
  const announcement = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = React.useRef({ values, onValueCommit });
  latest.current = { values, onValueCommit };
  const reduced = React.useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
  const titleId = React.useId();
  const summary = React.useCallback((list: number[]) => segments.map((segment, index) => `${segment.label} ${list[index] ?? 0}%`).join(", "), [segments]);
  const change = React.useCallback((next: number[]) => {
    if (sameAllocations(next, values)) return;
    if (value === undefined) setLocalValue(next);
    onValueChange?.(next);
  }, [values, value, onValueChange]);
  const commit = (next: number[]) => { change(next); onValueCommit?.(next); };
  const announceSoon = (text: string) => { clearTimeout(announcement.current); announcement.current = setTimeout(() => setAnnounce(text), 300); };
  const finish = React.useCallback(() => { if (!drag.current) return; drag.current = null; setDragging(-1); setAnnounce(summary(latest.current.values)); latest.current.onValueCommit?.(latest.current.values); }, [summary]);
  React.useEffect(() => {
    const element = track.current;
    if (!element) return;
    const update = () => setTrackWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (dragging < 0) return;
    const move = (event: PointerEvent) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId || !active.width) return;
      const position = (event.clientX - active.left) / active.width * 100;
      change(shiftAllocation(active.start, segments, locked, active.index, position - allocationSum(active.start.slice(0, active.index + 1)), safeStep));
    };
    const up = (event: PointerEvent) => { if (drag.current?.pointerId === event.pointerId) finish(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, [dragging, change, segments, locked, safeStep, finish]);
  React.useEffect(() => () => clearTimeout(announcement.current), []);
  const pointerDown = (index: number) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || !allocationReceivers(segments, locked, index) || (event.pointerType === "mouse" && event.button !== 0) || !track.current) return;
    event.preventDefault();
    onInteractionStart?.(event);
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = track.current.getBoundingClientRect();
    drag.current = { index, pointerId: event.pointerId, start: values, left: rect.left, width: rect.width };
    setDragging(index);
  };
  const keyDown = (index: number) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    const pair = allocationReceivers(segments, locked, index);
    if (!editable || !pair || event.metaKey || event.ctrlKey || event.altKey) return;
    const large = Math.max(safeStep, Math.round(10 / safeStep) * safeStep);
    const bounds = allocationRange(values, segments, pair, safeStep);
    const delta = event.key === "ArrowRight" || event.key === "ArrowUp" ? event.shiftKey ? large : safeStep : event.key === "ArrowLeft" || event.key === "ArrowDown" ? event.shiftKey ? -large : -safeStep : event.key === "PageUp" ? large : event.key === "PageDown" ? -large : event.key === "Home" ? bounds.min : event.key === "End" ? bounds.max : undefined;
    if (delta === undefined) return;
    event.preventDefault();
    onInteractionStart?.(event);
    setFocused(index);
    const next = shiftAllocation(values, segments, locked, index, delta, safeStep);
    commit(next);
    announceSoon(summary(next));
  };
  const doubleClick = (index: number) => (event: React.MouseEvent) => {
    if (!editable || !equalizeOnDoubleClick || !allocationReceivers(segments, locked, index)) return;
    onInteractionStart?.(event);
    const next = equalizeAllocation(values, segments, locked, index, safeStep);
    commit(next);
    setAnnounce(summary(next));
  };
  const toggleLock = (segment: AllocationSegment) => (event: React.MouseEvent) => {
    if (!editable) return;
    onInteractionStart?.(event);
    const nextLocked = !locked.includes(segment.id);
    if (lockedIds === undefined) setLocalLocked(nextLocked ? [...locked, segment.id] : locked.filter((id) => id !== segment.id));
    onLockedChange?.(segment.id, nextLocked);
    setAnnounce(`${segment.label} ${nextLocked ? "locked" : "unlocked"}`);
  };
  const reset = (event: React.MouseEvent) => {
    if (!editable || !initial.current) return;
    onInteractionStart?.(event);
    if (lockedIds === undefined) setLocalLocked(initial.current.locked);
    for (const segment of segments) {
      const before = locked.includes(segment.id);
      const after = initial.current.locked.includes(segment.id);
      if (before !== after) onLockedChange?.(segment.id, after);
    }
    commit(initial.current.values);
    onReset?.();
    setAnnounce(`Reset. ${summary(initial.current.values)}`);
  };
  const active = dragging >= 0 ? dragging : focused;
  const activePair = editable && active >= 0 ? allocationReceivers(segments, locked, active) : null;
  const dirty = initial.current !== null && (!sameAllocations(values, initial.current.values) || locked.length !== initial.current.locked.length || locked.some((id) => !initial.current!.locked.includes(id)));
  const interactivePair = activePair ? [activePair.left, activePair.right] : [];
  return <div {...props} data-slot="allocation-slider" data-values={values.join(",")} data-locked={locked.join(",")} data-mode={mode} data-dragging={dragging} role="group" aria-label={title ? undefined : ariaLabel} aria-labelledby={title ? titleId : undefined} className={cn("@container/allocation w-full", mode === "disabled" && "opacity-50", className)}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div id={titleId} className="typ-body-bold min-w-0">{title}</div><div className="flex items-center gap-3">{showReset && editable ? <Button size="sm" variant="ghost" disabled={!dirty} onClick={reset}>{resetLabel}</Button> : null}{total !== undefined ? <span className="typ-heading-5 tabular-nums">{formatAmount(total)}</span> : null}</div></div>
    <div className="pt-5"><div ref={track} data-track className="relative h-11 w-full select-none rounded-lg border border-outline bg-elevation-3">
      <div className="absolute inset-0 overflow-hidden rounded-[inherit]">{segments.map((segment, index) => {
        const share = values[index] ?? 0;
        const left = index ? cumulative[index - 1] : 0;
        const isLocked = locked.includes(segment.id);
        const tone = segment.color ?? tones[index % tones.length];
        const emphasized = interactivePair.includes(index);
        const width = trackWidth * share / 100;
        const showLabel = width >= 140;
        const showShare = width >= 48;
        return <div key={segment.id} data-segment={segment.id} data-value={share} data-locked={isLocked || undefined} title={!showShare ? `${segment.label} ${share}%` : undefined} className={cn("absolute inset-y-0 origin-left", !reduced && dragging < 0 && "transition-[left,width] duration-300 ease-out")} style={{ left: `${left}%`, width: `${share}%`, backgroundColor: `color-mix(in oklab, var(--${tone}) ${emphasized ? 85 : 65}%, transparent)`, backgroundImage: isLocked ? `repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklab, var(--${tone}) 50%, transparent) 5px 7px)` : undefined, opacity: activePair && !emphasized ? 0.85 : 1 }}>
          {showShare ? <span className="typ-body absolute inset-0 flex items-center overflow-hidden px-2.5 whitespace-nowrap">{showLabel ? <span className="typ-body-bold mr-1 truncate">{segment.label}</span> : null}<span className="typ-body tabular-nums">{share}%</span></span> : null}
        </div>;
      })}</div>
      {segments.slice(0, -1).map((segment, index) => {
        const pair = allocationReceivers(segments, locked, index);
        const disabled = !editable || !pair;
        const left = pair ? segments[pair.left] : segment;
        const right = pair ? segments[pair.right] : segments[index + 1];
        const leftValue = values[pair?.left ?? index] ?? 0;
        const rightValue = values[pair?.right ?? index + 1] ?? 0;
        const bounds = pair ? allocationRange(values, segments, pair, safeStep) : { min: 0, max: 0 };
        return <div key={segment.id} data-divider={index} role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined} aria-orientation="horizontal" aria-label={`${left?.label ?? ""} and ${right?.label ?? ""}`} aria-valuemin={leftValue + bounds.min} aria-valuemax={leftValue + bounds.max} aria-valuenow={leftValue} aria-valuetext={`${left?.label ?? ""} ${leftValue} percent, ${right?.label ?? ""} ${rightValue} percent`} style={{ left: `${cumulative[index]}%` }} onPointerDown={pointerDown(index)} onKeyDown={keyDown(index)} onDoubleClick={doubleClick(index)} onFocus={() => setFocused(index)} onBlur={() => setFocused((current) => current === index ? -1 : current)} className={cn("group absolute top-1/2 z-10 flex h-[calc(100%+8px)] w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center outline-none", disabled ? "cursor-default" : "cursor-ew-resize touch-none")}><span data-handle className={cn("block h-full rounded-full border border-outline bg-paper shadow-sm transition-[width,box-shadow] group-focus-visible:outline-2 group-focus-visible:outline-ion-deep motion-reduce:transition-none", disabled ? "w-px opacity-50" : dragging === index ? "w-1.5" : "w-1 group-hover:w-1.5")} /></div>;
      })}
      {activePair ? <div aria-hidden data-tooltip className="typ-hint-inverse pointer-events-none absolute bottom-full z-20 mb-1 -translate-x-1/2 rounded-sm bg-ink px-2 py-1 whitespace-nowrap" style={{ left: `${Math.min(100 - Math.min(50, 65 / Math.max(1, trackWidth) * 100), Math.max(Math.min(50, 65 / Math.max(1, trackWidth) * 100), cumulative[active] ?? 0))}%` }}>{segments[activePair.left]?.label} {values[activePair.left]} · {segments[activePair.right]?.label} {values[activePair.right]}</div> : null}
    </div></div>
    {showLegend ? <ul data-legend className="mt-3 grid grid-cols-2 gap-2 @min-[480px]/allocation:grid-cols-4">{segments.map((segment, index) => {
      const share = values[index] ?? 0;
      const isLocked = locked.includes(segment.id);
      const tone = segment.color ?? tones[index % tones.length];
      return <li key={segment.id} data-legend-item={segment.id} data-locked={isLocked || undefined} className={cn("flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5", isLocked && "bg-elevation-3")}><span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `var(--${tone})` }} /><span className="min-w-0 flex-1"><span className="typ-caption block truncate">{segment.label}</span><span data-amount={total !== undefined ? total * share / 100 : share} className="typ-body-bold block tabular-nums">{total !== undefined ? formatAmount(total * share / 100) : `${share}%`}</span></span>{mode === "readOnly" || mode === "read-only" ? <Lock aria-label={isLocked ? `${segment.label} locked` : `${segment.label} unlocked`} className={cn("size-3.5 shrink-0", !isLocked && "opacity-35")} /> : <IconButton size="sm" variant="ghost" label={`${isLocked ? "Unlock" : "Lock"} ${segment.label}`} disabled={!editable} aria-pressed={isLocked} onClick={toggleLock(segment)}>{isLocked ? <Lock /> : <LockOpen />}</IconButton>}</li>;
    })}</ul> : null}
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{announce}</p>
  </div>;
}
function prefersReducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function subscribeReducedMotion(onChange: () => void) { const media = window.matchMedia("(prefers-reduced-motion: reduce)"); media.addEventListener("change", onChange); return () => media.removeEventListener("change", onChange); }
