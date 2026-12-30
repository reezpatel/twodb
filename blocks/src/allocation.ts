export type AllocationMode = "editable" | "disabled" | "readOnly" | "read-only";
export type AllocationTone = "info" | "success" | "warning" | "ion" | "transmute";
export interface AllocationSegment { id: string; label: string; color?: AllocationTone; min?: number; locked?: boolean }
export interface AllocationPair { left: number; right: number }

export const allocationRound = (value: number, step: number) => Math.round(Math.round(value / step) * step * 1e6) / 1e6;
const floorTo = (value: number, step: number) => Math.round(Math.floor(value / step + 1e-9) * step * 1e6) / 1e6;
export const allocationSum = (values: number[]) => values.reduce((total, value) => total + value, 0);
export const sameAllocations = (a: number[], b: number[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** A normalized share for every segment, keeping minima and the 100% total. */
export function normalizeAllocations(input: number[] | undefined, segments: AllocationSegment[], step: number, locked: string[] = []): number[] {
  if (!segments.length) return [];
  const base = input?.length === segments.length ? input : segments.map(() => 100 / segments.length);
  const values = base.map((raw, index) => Math.max(0, segments[index]?.min ?? 0, allocationRound(Number.isFinite(raw) ? raw : 0, step)));
  let difference = allocationRound(100 - allocationSum(values), step);
  if (difference === 0) return values;
  const receivers = segments.map((_, index) => index).filter((index) => !locked.includes(segments[index]!.id));
  const candidates = difference < 0 ? receivers.filter((index) => values[index]! > (segments[index]?.min ?? 0)) : receivers;
  const ordered = candidates.reverse();
  for (const index of ordered) {
    const minimum = segments[index]?.min ?? 0;
    const change = difference < 0 ? Math.max(difference, minimum - values[index]!) : difference;
    values[index] = allocationRound(values[index]! + change, step);
    difference = allocationRound(difference - change, step);
    if (difference === 0) break;
  }
  return values;
}

/** Locked shares are skipped; the nearest editable segments on either side trade their shares. */
export function allocationReceivers(segments: AllocationSegment[], locked: string[], divider: number): AllocationPair | null {
  if (divider < 0 || divider >= segments.length - 1) return null;
  if (locked.includes(segments[divider]!.id) && locked.includes(segments[divider + 1]!.id)) return null;
  let left = divider;
  while (left >= 0 && locked.includes(segments[left]!.id)) left--;
  let right = divider + 1;
  while (right < segments.length && locked.includes(segments[right]!.id)) right++;
  return left < 0 || right >= segments.length ? null : { left, right };
}

export function allocationRange(values: number[], segments: AllocationSegment[], pair: AllocationPair, step: number) {
  return { min: -floorTo(values[pair.left]! - (segments[pair.left]?.min ?? 0), step), max: floorTo(values[pair.right]! - (segments[pair.right]?.min ?? 0), step) };
}

export function shiftAllocation(values: number[], segments: AllocationSegment[], locked: string[], divider: number, delta: number, step: number): number[] {
  const pair = allocationReceivers(segments, locked, divider);
  if (!pair) return values;
  const range = allocationRange(values, segments, pair, step);
  const amount = allocationRound(Math.min(range.max, Math.max(range.min, delta)), step);
  if (!amount) return values;
  const next = [...values];
  next[pair.left] = allocationRound(next[pair.left]! + amount, step);
  next[pair.right] = allocationRound(next[pair.right]! - amount, step);
  return next;
}

/** Equalize only the pair affected by a divider, respecting both floors. */
export function equalizeAllocation(values: number[], segments: AllocationSegment[], locked: string[], divider: number, step: number): number[] {
  const pair = allocationReceivers(segments, locked, divider);
  if (!pair) return values;
  const total = values[pair.left]! + values[pair.right]!;
  const left = Math.max(segments[pair.left]?.min ?? 0, Math.min(allocationRound(total - (segments[pair.right]?.min ?? 0), step), allocationRound(total / 2, step)));
  const right = allocationRound(total - left, step);
  if (right < (segments[pair.right]?.min ?? 0)) return values;
  const next = [...values];
  next[pair.left] = left;
  next[pair.right] = right;
  return next;
}
