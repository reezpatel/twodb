/** Which column an event gets, of how many, so that those at the same time are side by side. */
export function columns(events: { start: number; end: number }[]): { column: number; of: number }[] {
  const order = events.map((_, i) => i).sort((a, b) => events[a]!.start - events[b]!.start || events[b]!.end - events[a]!.end);
  const out: { column: number; of: number }[] = events.map(() => ({ column: 0, of: 1 }));
  let group: number[] = [];
  let ends: number[] = [];
  let until = -Infinity;
  const close = () => {
    for (const i of group) out[i]!.of = ends.length;
    [group, ends] = [[], []];
  };
  for (const i of order) {
    const e = events[i]!;
    if (e.start >= until) close();
    let c = ends.findIndex((end) => end <= e.start);
    if (c < 0) c = ends.push(0) - 1;
    ends[c] = Math.max(e.end, e.start + 1);
    out[i]!.column = c;
    group.push(i);
    until = group.length === 1 ? ends[c]! : Math.max(until, ends[c]!);
  }
  close();
  return out;
}

/** Puts bars over several days into as few lines as possible. Gives the line of each. */
export function lanes(bars: { from: number; to: number }[]): number[] {
  const order = bars.map((_, i) => i).sort((a, b) => bars[a]!.from - bars[b]!.from || bars[b]!.to - bars[a]!.to);
  const ends: number[] = [];
  const out = bars.map(() => 0);
  for (const i of order) {
    let l = ends.findIndex((end) => end < bars[i]!.from);
    if (l < 0) l = ends.push(0) - 1;
    ends[l] = bars[i]!.to;
    out[i] = l;
  }
  return out;
}
