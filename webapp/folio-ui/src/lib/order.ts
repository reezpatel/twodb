/**
 * Places in a list: texts that sort between their neighbours, so moving something changes one row. The same as
 * `plugins/tacktick/core/src/order.rs`.
 */
import { inOrder } from "@twodb/blocks/page";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** Longer ones only come from many insertions at the same spot. Then their neighbours get new places as well. */
const LONG = 24;
const digit = (c: string | undefined) => DIGITS.indexOf(c ?? "0");
/** How long the integer is, with its first letter. */
const lengthOf = (head: string) => (head >= "a" ? head.charCodeAt(0) - 97 + 2 : 90 - head.charCodeAt(0) + 2);
const parts = (place: string): [string, string] => ((n) => [place.slice(0, n), place.slice(n)])(lengthOf(place[0]!));
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function step(int: string, by: 1 | -1): string | undefined {
  const [head, digits] = [int[0]!, int.slice(1).split("")];
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = digit(digits[i]) + by;
    if (d >= 0 && d < 62) {
      digits[i] = DIGITS[d]!;
      return head + digits.join("");
    }
    digits[i] = by > 0 ? "0" : "z";
  }
  if (head === (by > 0 ? "z" : "A")) return;
  if (head === (by > 0 ? "Z" : "a")) return by > 0 ? "a0" : "Zz";
  const next = String.fromCharCode(head.charCodeAt(0) + by);
  return next + (by > 0 ? "0" : "z").repeat(lengthOf(next) - 1);
}
/** A fraction between two others. Without `b` it is only higher than `a`. */
function middle(a: string, b?: string): string {
  let out = "";
  for (;;) {
    const low = a ? digit(a[0]) : 0;
    const high = b === undefined ? 62 : b ? digit(b[0]) : 0;
    if (high > low + 1) return out + DIGITS[(low + high) >> 1];
    if (high === low + 1) {
      if (b !== undefined && b.length > 1) return out + DIGITS[high];
      b = undefined;
    }
    out += DIGITS[low];
    a = a.slice(1);
    b = b?.slice(1);
  }
}
/** A place after `a` and before `b`; without one of them, at that end. `a` has to be lower than `b`. */
export function between(a?: string, b?: string): string {
  if (a === undefined && b === undefined) return "a0";
  if (a === undefined) {
    const [int, fraction] = parts(b!);
    return fraction ? int : (step(int, -1) ?? int + middle("", ""));
  }
  const [ai, af] = parts(a);
  if (b === undefined) return step(ai, 1) ?? ai + middle(af);
  const [bi, bf] = parts(b);
  if (ai === bi) return ai + middle(af, bf);
  const next = step(ai, 1);
  return next && next < b ? next : ai + middle(af);
}
/** Several at once, so that they stay short. */
export function spread(a: string | undefined, b: string | undefined, count: number): string[] {
  if (count <= 0) return [];
  if (a === undefined || b === undefined) {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      if (b === undefined) a = between(a, b);
      else b = between(a, b);
      out.push((b === undefined ? a : b)!);
    }
    return b === undefined ? out : out.reverse();
  }
  const half = count >> 1;
  const mid = between(a, b);
  return [...spread(a, mid, half), mid, ...spread(mid, b, count - half - 1)];
}

/** Gives places to a list, in its order, and changes as few of them as possible. `placeOf` is what each has now. */
export function placed(ids: readonly string[], placeOf: (id: string) => string | undefined): Map<string, string> {
  const items = ids.map((id) => ({ id, place: placeOf(id) }));
  const stay = inOrder(items.map((x) => (x.place ? { place: x.place, id: x.id } : undefined)), (a, b) => compare(a.place, b.place) || compare(a.id, b.id));
  const out = new Map<string, string>();
  for (let i = 0; i < items.length; i++) {
    if (stay.has(i)) continue;
    let [from, to] = [i, i];
    while (to + 1 < items.length && !stay.has(to + 1)) to++;
    for (let wide = 0; ; wide = wide ? wide * 4 : 8) {
      const [low, high] = [from ? (out.get(ids[from - 1]!) ?? items[from - 1]!.place) : undefined, items[to + 1]?.place];
      // Two people may have put something at the same place at the same time.
      if (low === undefined || high === undefined || low < high) {
        const places = spread(low, high, to - from + 1);
        if (places.every((p) => p.length <= LONG) || (from === 0 && to === items.length - 1)) {
          places.forEach((p, n) => out.set(ids[from + n]!, p));
          break;
        }
      }
      from = Math.max(0, from - wide);
      to = Math.min(items.length - 1, to + Math.max(1, wide));
      while (to + 1 < items.length && !stay.has(to + 1)) to++;
    }
    i = to;
  }
  return out;
}
