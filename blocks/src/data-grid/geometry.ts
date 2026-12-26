/** What a `DataGrid` calculates, without React and without the browser. */

/** Where each column begins, and at last where they end. */
export function starts(widths: readonly number[]): number[] {
  const out = [0];
  for (const w of widths) out.push(out.at(-1)! + w);
  return out;
}
/** The last of these places that is not after `at`. */
export function indexAt(places: readonly number[], at: number): number {
  let [low, high] = [0, places.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (places[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}
/** The columns between `from` and `to`, first and after the last. */
export function between(places: readonly number[], from: number, to: number): [number, number] {
  const count = places.length - 1;
  if (count <= 0) return [0, 0];
  return [Math.min(count, Math.max(0, indexAt(places, from))), Math.min(count, indexAt(places, Math.max(from, to - 0.5)) + 1)];
}

/** Cells as spreadsheets copy them: tabs between columns, and quotes around what has a tab, a new line or quotes in it. */
export function toTabs(rows: readonly (readonly string[])[]): string {
  const cell = (t: string) => (/[\t\n\r"]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t);
  return rows.map((r) => r.map(cell).join("\t")).join("\n");
}
export function fromTabs(text: string): string[][] {
  const t = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const rows: string[][] = [[]];
  let i = 0;
  for (;;) {
    let cell = "";
    if (t[i] === '"') {
      // Only if it also ends like one. Otherwise somebody has just written a quote.
      let [at, inside] = [i + 1, ""];
      for (; at < t.length; at++) {
        if (t[at] !== '"') inside += t[at];
        else if (t[at + 1] === '"') (inside += '"'), at++;
        else break;
      }
      const after = t[at + 1];
      if (at < t.length && (after === undefined || after === "\t" || after === "\n")) (cell = inside), (i = at + 1);
      else while (i < t.length && t[i] !== "\t" && t[i] !== "\n") cell += t[i++];
    } else while (i < t.length && t[i] !== "\t" && t[i] !== "\n") cell += t[i++];
    rows.at(-1)!.push(cell);
    if (i >= t.length) return rows;
    if (t[i++] === "\n") rows.push([]);
  }
}
/** Copied cells for a marked range: one cell fills all of it, and a smaller block is repeated if it fits several times. */
export function tiled(cells: string[][], rows: number, columns: number): string[][] {
  const [h, w] = [cells.length, Math.max(...cells.map((r) => r.length))];
  const [down, right] = [rows > h && rows % h === 0 ? rows / h : 1, columns > w && columns % w === 0 ? columns / w : 1];
  return Array.from({ length: h * down }, (_, r) => Array.from({ length: w * right }, (_, c) => cells[r % h]![c % w] ?? ""));
}
/** The list after `id` was put before `before`, or at the end. */
export function moved<T extends { id: string }>(list: readonly T[], id: string, before: string | null): T[] {
  const it = list.find((x) => x.id === id);
  if (!it || before === id) return [...list];
  const out = list.filter((x) => x.id !== id);
  const at = before === null ? -1 : out.findIndex((x) => x.id === before);
  out.splice(at < 0 ? out.length : at, 0, it);
  return out;
}
