export const SLIDER_SIZES = {
  sm: { track: 6, thumb: 44, handle: 20, outer: 4, inner: 2, iconPadding: 6, dotInset: 6 },
  default: { track: 8, thumb: 44, handle: 28, outer: 6, inner: 2, iconPadding: 8, dotInset: 8 },
  md: { track: 12, thumb: 44, handle: 36, outer: 8, inner: 3, iconPadding: 10, dotInset: 10 },
} as const;
export type SliderSize = keyof typeof SLIDER_SIZES;
export const SLIDER_HANDLE_GAP = 6;

export function sliderClamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/** Snap relative to the minimum, including non-integer and non-100 ranges. */
export function sliderSnap(value: number, min: number, max: number, step: number): number {
  const clamped = sliderClamp(value, min, max);
  if (!(step > 0) || !Number.isFinite(step)) return clamped;
  const snapped = min + Math.round((clamped - min) / step) * step;
  return sliderClamp(Number(snapped.toFixed(10)), min, max);
}

export function sliderValueFromPointer(clientX: number, left: number, width: number, min: number, max: number, step: number): number {
  if (width <= 0 || max <= min) return min;
  return sliderSnap(min + sliderClamp((clientX - left) / width, 0, 1) * (max - min), min, max, step);
}

/** Every emitted value is sorted, snapped, and within the requested separation. */
export function sliderNormalizeValues(values: readonly number[], min: number, max: number, step: number, separation = 0): number[] {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const sorted = (values.length ? values : [low]).map((value) => sliderSnap(value, low, high, step)).sort((a, b) => a - b);
  const gap = Math.max(0, separation);
  if (sorted.length > 1 && (sorted.length - 1) * gap > high - low) {
    const midpoint = sliderSnap((low + high) / 2, low, high, step);
    return sorted.map(() => midpoint);
  }
  for (let index = sorted.length - 1; index > 0; index--) {
    if (sorted[index]! - sorted[index - 1]! >= gap) continue;
    const previous = sorted[index - 1]!;
    if (previous - gap < low) sorted[index] = Math.min(high, low + gap);
    else sorted[index - 1] = previous - gap;
  }
  return sorted;
}

/** Move one handle without letting it cross its neighbors. */
export function sliderConstrainValue(values: readonly number[], index: number, value: number, min: number, max: number, step: number, separation = 0): number {
  const lower = index === 0 ? min : values[index - 1]! + separation;
  const upper = index === values.length - 1 ? max : values[index + 1]! - separation;
  if (lower > upper) return values[index] ?? min;
  return sliderSnap(value, lower, upper, step);
}

export function sliderClosestThumb(values: readonly number[], value: number): number {
  let closest = 0;
  let distance = Infinity;
  values.forEach((item, index) => {
    const difference = Math.abs(item - value);
    if (difference <= distance) { closest = index; distance = difference; }
  });
  return closest;
}

export function sliderThumbPositions(values: readonly number[], min: number, max: number, width: number, dragging: number | null): number[] {
  const range = Math.max(1e-10, max - min);
  const positions = values.map((value) => sliderClamp((value - min) / range * 100, 0, 100));
  if (values.length < 2) return positions;
  const gap = (index: number) => (dragging === index ? 1 : 2) + SLIDER_HANDLE_GAP;
  const visualGap = width > 0 ? (gap(0) + gap(1)) / width * 100 : 4;
  if (positions[1]! - positions[0]! >= visualGap) return positions;
  const middle = (positions[0]! + positions[1]!) / 2;
  const first = sliderClamp(middle - visualGap / 2, 0, 100 - visualGap);
  return [first, Math.min(100, first + visualGap), ...positions.slice(2)];
}

export interface SliderTrackSegment { active: boolean; start: number; end: number; leftGap: number; rightGap: number }
export function sliderTrackSegments(values: readonly number[], positions: readonly number[], centered: boolean, dragging: number | null): SliderTrackSegment[] {
  const gap = (index: number) => (dragging === index ? 1 : 2) + SLIDER_HANDLE_GAP;
  if (centered && values.length === 1) {
    const value = positions[0]!;
    if (value < 50) return [
      { active: false, start: 0, end: value, leftGap: 0, rightGap: gap(0) },
      { active: true, start: value, end: 50, leftGap: gap(0), rightGap: 0 },
      { active: false, start: 50, end: 100, leftGap: SLIDER_HANDLE_GAP, rightGap: 0 },
    ];
    if (value > 50) return [
      { active: false, start: 0, end: 50, leftGap: 0, rightGap: SLIDER_HANDLE_GAP },
      { active: true, start: 50, end: value, leftGap: 0, rightGap: gap(0) },
      { active: false, start: value, end: 100, leftGap: gap(0), rightGap: 0 },
    ];
    return [
      { active: false, start: 0, end: 50, leftGap: 0, rightGap: gap(0) },
      { active: false, start: 50, end: 100, leftGap: gap(0), rightGap: 0 },
    ];
  }
  if (values.length > 1) {
    const first = positions[0]!;
    const second = positions[1]!;
    return [
      { active: false, start: 0, end: first, leftGap: 0, rightGap: gap(0) },
      { active: true, start: first, end: second, leftGap: gap(0), rightGap: gap(1) },
      { active: false, start: second, end: 100, leftGap: gap(1), rightGap: 0 },
    ];
  }
  const value = positions[0] ?? 0;
  return [
    { active: true, start: 0, end: value, leftGap: 0, rightGap: gap(0) },
    { active: false, start: value, end: 100, leftGap: gap(0), rightGap: 0 },
  ];
}

export function sliderTicks(min: number, max: number, step: number, limit = 200): number[] {
  if (!(step > 0) || !Number.isFinite(step) || max <= min) return [];
  const count = Math.floor((max - min) / step);
  if (count > limit) return [];
  return Array.from({ length: count + 1 }, (_, index) => sliderSnap(min + index * step, min, max, step));
}

export function sliderTickActive(tick: number, values: readonly number[], centered: boolean, min: number, max: number): boolean {
  if (values.length > 1) return tick >= values[0]! && tick <= values[1]!;
  const value = values[0] ?? 0;
  if (!centered) return tick <= value;
  const midpoint = (min + max) / 2;
  return value < midpoint ? tick >= value && tick <= midpoint : tick >= midpoint && tick <= value;
}

export function sliderActiveClip(segments: readonly SliderTrackSegment[]): string {
  const active = segments.find((segment) => segment.active);
  if (!active) return "0% 0%, 0% 0%, 0% 0%, 0% 0%";
  const left = active.leftGap ? `calc(${active.start}% + ${active.leftGap}px)` : `${active.start}%`;
  const right = active.rightGap ? `calc(${active.end}% - ${active.rightGap}px)` : `${active.end}%`;
  return `${left} 0%, ${right} 0%, ${right} 100%, ${left} 100%`;
}
