/**
 * Places in a list: texts that sort between their neighbours, so moving something changes one row. The same as
 * `plugins/tacktick/core/src/order.rs`, for statuses, fields and other short lists. Tickets are placed by the server.
 */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const digit = (c: string | undefined) => DIGITS.indexOf(c ?? "0");
/** How long the integer is, with its first letter. */
const lengthOf = (head: string) => (head >= "a" ? head.charCodeAt(0) - 97 + 2 : 90 - head.charCodeAt(0) + 2);
const parts = (place: string): [string, string] => ((n) => [place.slice(0, n), place.slice(n)])(lengthOf(place[0]!));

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
/** A place after `a` and before `b`; without one of them, at that end. An empty text lets the server choose the end. */
export function between(a: string | undefined, b: string | undefined): string {
  if (a === undefined && b === undefined) return "";
  if (a === undefined) {
    const [int, fraction] = parts(b!);
    return fraction ? int : (step(int, -1) ?? "");
  }
  const [ai, af] = parts(a);
  if (b === undefined) return step(ai, 1) ?? ai + middle(af);
  const [bi, bf] = parts(b);
  if (ai === bi) return ai + middle(af, bf);
  const next = step(ai, 1);
  return next && next < b ? next : ai + middle(af);
}
/** The place of a row that moves by one, up (-1) or down (1). `undefined` at the end of the list. */
export function moved<T extends { place: string }>(list: T[], from: number, by: 1 | -1): string | undefined {
  if (!list[from + by]) return;
  const rest = list.filter((_, i) => i !== from);
  const to = from + by;
  return between(rest[to - 1]?.place, rest[to]?.place);
}
