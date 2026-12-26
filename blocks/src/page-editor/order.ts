/** The longest part of a list that is in order already, by its numbers in the list. What is `undefined` is never part of it. */
export function inOrder<T>(list: (T | undefined)[], compare: (a: T, b: T) => number): Set<number> {
  const ends: number[] = [];
  const before = new Int32Array(list.length).fill(-1);
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (x === undefined) continue;
    // Mostly it simply goes on.
    let [low, high] = [0, ends.length];
    if (high && compare(list[ends[high - 1]!]!, x) < 0) low = high;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (compare(list[ends[mid]!]!, x) < 0) low = mid + 1;
      else high = mid;
    }
    if (low) before[i] = ends[low - 1]!;
    ends[low] = i;
  }
  const out = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) out.add(i);
  return out;
}
