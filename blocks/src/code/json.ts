/** Paths, folding and searching in JSON. Without React. */
export type JsonPart = string | number;

/** `steps.a.b[0]['odd key']`: how an expression gets to a value. `root` is where the JSON itself is. */
export function toExpression(root: string, parts: readonly JsonPart[]): string {
  let out = root;
  for (const p of parts) {
    if (typeof p === "number") out += `[${p}]`;
    else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(p)) out += out ? `.${p}` : p;
    else out += `['${p.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}']`;
  }
  return out;
}

const CHUNK = 100;
export interface JsonRow {
  id: string;
  depth: number;
  parts: JsonPart[];
  value: unknown;
  /** Some entries of a long list, from here to before there. */
  range?: [number, number];
  /** How many are in it. Undefined: nothing can be in it. */
  count?: number;
  open: boolean;
}
const idOf = (parts: readonly JsonPart[], range?: [number, number]) => JSON.stringify(parts) + (range ? `#${range[0]}-${range[1]}` : "");
export const isBox = (v: unknown): v is object => typeof v === "object" && v !== null;
const keysOf = (v: object): number | string[] => (Array.isArray(v) ? v.length : Object.keys(v));
/** A list of 100,000 has 10 groups of 10,000, and these have 100 groups of 100. */
function sizeOfGroups(count: number): number | undefined {
  if (count <= CHUNK) return undefined;
  let size = CHUNK;
  while (count / size > CHUNK) size *= CHUNK;
  return size;
}

/** Only what is open. */
export function rowsOf(value: unknown, open: ReadonlySet<string>): JsonRow[] {
  const out: JsonRow[] = [];
  const add = (v: unknown, parts: JsonPart[], depth: number) => {
    const keys = isBox(v) ? keysOf(v) : undefined;
    const count = typeof keys === "number" ? keys : keys?.length;
    const id = idOf(parts);
    const isOpen = !!count && open.has(id);
    out.push({ id, depth, parts, value: v, count, open: isOpen });
    if (isOpen) within(v as object, keys!, parts, depth + 1, 0, count);
  };
  const within = (v: object, keys: number | string[], parts: JsonPart[], depth: number, from: number, to: number) => {
    const size = sizeOfGroups(to - from);
    if (!size) {
      for (let i = from; i < to; i++) {
        const key = typeof keys === "number" ? i : keys[i]!;
        add((v as Record<JsonPart, unknown>)[key], [...parts, key], depth);
      }
      return;
    }
    for (let i = from; i < to; i += size) {
      const range: [number, number] = [i, Math.min(i + size, to)];
      const id = idOf(parts, range);
      const isOpen = open.has(id);
      out.push({ id, depth, parts, value: v, range, count: range[1] - range[0], open: isOpen });
      if (isOpen) within(v, keys, parts, depth + 1, ...range);
    }
  };
  add(value, [], 0);
  return out;
}

/** The ids that must be open to see this place. */
export function openTo(value: unknown, parts: readonly JsonPart[]): string[] {
  const out: string[] = [];
  let v = value;
  parts.forEach((p, depth) => {
    if (!isBox(v)) return;
    const [here, keys] = [parts.slice(0, depth), keysOf(v)];
    out.push(idOf(here));
    const at = typeof keys === "number" ? Number(p) : keys.indexOf(String(p));
    let [from, to] = [0, typeof keys === "number" ? keys : keys.length];
    for (let size = sizeOfGroups(to - from); size; size = sizeOfGroups(to - from)) {
      from += Math.floor((at - from) / size) * size;
      to = Math.min(from + size, to);
      out.push(idOf(here, [from, to]));
    }
    v = (v as Record<JsonPart, unknown>)[p];
  });
  return out;
}
/** What is open at the start: so many levels, but no groups. */
export function openLevels(value: unknown, levels: number): string[] {
  const out: string[] = [];
  const add = (v: unknown, parts: JsonPart[]) => {
    if (!isBox(v) || parts.length >= levels || out.length > 200) return;
    out.push(idOf(parts));
    const keys = keysOf(v);
    if ((typeof keys === "number" ? keys : keys.length) > CHUNK) return;
    if (typeof keys === "number") for (let i = 0; i < keys; i++) add((v as unknown[])[i], [...parts, i]);
    else for (const k of keys) add((v as Record<string, unknown>)[k], [...parts, k]);
  };
  add(value, []);
  return out;
}

/** Where names or values have this text. */
export function findIn(value: unknown, text: string, most = 1000): JsonPart[][] {
  const wanted = text.toLowerCase();
  const out: JsonPart[][] = [];
  if (!wanted) return out;
  const has = (v: unknown) => String(v).toLowerCase().includes(wanted);
  const path: JsonPart[] = [];
  const look = (v: unknown, named: boolean): boolean => {
    if (named || (!isBox(v) && v !== undefined && has(v))) out.push([...path]);
    if (out.length >= most) return true;
    if (!isBox(v)) return false;
    const list = Array.isArray(v);
    for (const [k, x] of list ? v.entries() : Object.entries(v)) {
      path.push(k);
      const full = look(x, !list && has(k));
      path.pop();
      if (full) return true;
    }
    return false;
  };
  look(value, false);
  return out;
}

/** A closed value in a few words. */
export function shortOf(v: unknown): string {
  if (!isBox(v)) return typeof v === "string" ? JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v) : String(v);
  const keys = keysOf(v);
  const n = typeof keys === "number" ? keys : keys.length;
  if (typeof keys === "number") return n === 0 ? "empty list" : n === 1 ? "1 entry" : `${n.toLocaleString("en")} entries`;
  return n === 0 ? "no fields" : `${keys.slice(0, 5).map((k) => (k.length > 24 ? `${k.slice(0, 24)}…` : k)).join(", ")}${n > 5 ? `, … ${n} fields` : ""}`;
}
