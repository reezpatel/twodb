import type { ToolCall } from "../api/worker.ts";
import type { Row, RowOf } from "./log.ts";

/** Calls that only look at something. Several of them become one line. */
const LOOKS = ["read", "search", "fetch", "think"];
const quiet = (r: Row): r is RowOf<"tool"> => r.type === "tool" && LOOKS.includes(r.call.kind) && r.call.state === "done" && !r.child;

export type Group = { key: string; tools: RowOf<"tool">[] };
/** At least three finished ones that follow each other are put together. The key stays when more are added. */
export function grouped(rows: readonly Row[]): (Row | Group)[] {
  const out: (Row | Group)[] = [];
  for (let i = 0; i < rows.length; ) {
    let end = i;
    while (end < rows.length && quiet(rows[end]!)) end++;
    if (end - i >= 3) {
      out.push({ key: `group ${rows[i]!.key}`, tools: rows.slice(i, end) as RowOf<"tool">[] });
      i = end;
    } else out.push(rows[i++]!);
  }
  return out;
}
export function groupTitle(g: Group): string {
  const count = (kinds: string[]) => g.tools.filter((t) => kinds.includes(t.call.kind)).length;
  const words = [
    [count(["read"]), "read", "file", "files"],
    [count(["search"]), "searched", "time", "times"],
    [count(["fetch"]), "loaded", "page", "pages"],
    [count(["think"]), "thought", "time", "times"],
  ] as const;
  const text = words.filter(([n]) => n).map(([n, did, one, many]) => `${did} ${n} ${n === 1 ? one : many}`).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One line of a change. */
export interface DiffLine {
  kind: "same" | "added" | "removed" | "gap";
  text: string;
  before?: number;
  after?: number;
}
/** More than this many different lines are not compared one by one. */
const MOST = 3_000;

/** The changed lines, with some around them. Finds the shortest way with the algorithm of Myers. */
export function diffLines(before: string | null, after: string | null, around = 3): DiffLine[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const middle = path(a.slice(start, a.length - end), b.slice(start, b.length - end));
  const all: DiffLine[] = [];
  let [x, y] = [0, 0];
  const same = (n: number) => {
    for (let i = 0; i < n; i++) all.push({ kind: "same", text: a[x]!, before: ++x, after: ++y });
  };
  same(start);
  for (const step of middle) {
    if (step === "same") same(1);
    else if (step === "removed") all.push({ kind: "removed", text: a[x]!, before: ++x });
    else all.push({ kind: "added", text: b[y]!, after: ++y });
  }
  same(end);
  return shorten(all, around);
}
function linesOf(text: string | null): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}
function path(a: string[], b: string[]): ("same" | "removed" | "added")[] {
  const plain = () => [...a.map(() => "removed" as const), ...b.map(() => "added" as const)];
  if (!a.length || !b.length || a.length + b.length > MOST) return plain();
  const most = a.length + b.length;
  // For each diagonal, how far one comes in `a` with this many steps.
  const v = new Int32Array(2 * most + 2);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    if (d > 1_000) return plain();
    trace.push(v.slice(most - d, most + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[most + k - 1]! < v[most + k + 1]!) ? v[most + k + 1]! : v[most + k - 1]! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      v[most + k] = x;
      if (x >= a.length && x - k >= b.length) return back(trace, a.length, b.length);
    }
  }
  return plain();
}
function back(trace: Int32Array[], x: number, y: number) {
  const out: ("same" | "removed" | "added")[] = [];
  for (let d = trace.length - 1; d >= 0; d--) {
    // `trace[d]` begins at the diagonal -d.
    const v = (k: number) => trace[d]![k + d]!;
    const k = x - y;
    const down = d > 0 && (k === -d || (k !== d && v(k - 1) < v(k + 1)));
    const from = d === 0 ? 0 : down ? v(k + 1) : v(k - 1);
    const start = d === 0 ? 0 : down ? from : from + 1;
    while (x > start) {
      out.push("same");
      x--;
      y--;
    }
    if (d > 0) {
      out.push(down ? "added" : "removed");
      if (down) y--;
      else x--;
    }
  }
  return out.reverse();
}
/** Leaves out what is the same and far from a change. */
function shorten(all: DiffLine[], around: number): DiffLine[] {
  const near = new Uint8Array(all.length);
  all.forEach((l, i) => l.kind !== "same" && near.fill(1, Math.max(0, i - around), i + around + 1));
  const out: DiffLine[] = [];
  for (let i = 0; i < all.length; i++) {
    if (near[i]) out.push(all[i]!);
    else {
      let n = i;
      while (n < all.length && !near[n]) n++;
      out.push({ kind: "gap", text: `${n - i} ${n - i === 1 ? "line" : "lines"}` });
      i = n - 1;
    }
  }
  return out;
}
export const countOf = (lines: readonly DiffLine[]) => ({ added: lines.filter((l) => l.kind === "added").length, removed: lines.filter((l) => l.kind === "removed").length });

/** The command of a call, if it has one. */
export function commandIn(call: ToolCall): string | undefined {
  const input = call.input as { command?: unknown } | null;
  if (call.kind !== "execute" || typeof input !== "object") return undefined;
  const c = input?.command;
  return typeof c === "string" ? c : Array.isArray(c) ? c.join(" ") : undefined;
}
/** Without colors and other control characters of a terminal. What was written over with `\r` is gone. */
export const plainOutput = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g, "")
    .replace(/\r+\n/g, "\n")
    .replace(/^.*\r(?=[^\n])/gm, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
