/** The data of a surface, and what its components take from it. The server has checked the components already; see `membrain-core`. */
export type Data = unknown;
export interface Component {
  id: string;
  component: string;
  [property: string]: unknown;
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const parts = (path: string) => path.split("/").filter(Boolean).map((p) => p.replaceAll("~1", "/").replaceAll("~0", "~"));

/** Inside of an entry of a list, `base` is its place. A path with `/` at the start is one of the whole data. */
export function placeOf(path: string, base = ""): string {
  if (path.startsWith("/")) return path === "/" ? "" : path;
  const rest = path === "." ? "" : path;
  return rest ? `${base}/${rest}` : base;
}
export function get(data: Data, place: string): unknown {
  let at = data;
  for (const p of parts(place)) {
    if (Array.isArray(at)) at = at[Number(p)];
    else if (isObject(at) && Object.hasOwn(at, p)) at = at[p];
    else return undefined;
  }
  return at;
}
/** A copy with another value there. What is missing on the way is made. */
export function set(data: Data, place: string, value: unknown): Data {
  const [first, ...rest] = parts(place);
  if (first === undefined) return value;
  const next = rest.map((p) => "/" + p.replaceAll("~", "~0").replaceAll("/", "~1")).join("");
  if (Array.isArray(data)) return data.map((v, i) => (i === Number(first) ? set(v, next, value) : v));
  const o = isObject(data) ? data : {};
  return { ...o, [first]: set(o[first], next, value) };
}
export const pathIn = (v: unknown): string | undefined => (isObject(v) && Object.keys(v).length === 1 && typeof v["@path"] === "string" ? v["@path"] : undefined);
/** The value of a property: fixed, or from the data. */
export function value(v: unknown, data: Data, base: string): unknown {
  const p = pathIn(v);
  return p === undefined ? v : get(data, placeOf(p, base));
}
/** Anything as text for people. */
export function text(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return v.toLocaleString();
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(", ");
  return isObject(v) && typeof v["name"] === "string" ? v["name"] : JSON.stringify(v);
}
const keyOf = (v: unknown, i: number) => (isObject(v) && (typeof v["id"] === "string" || typeof v["id"] === "number") ? String(v["id"]) : String(i));
/** The components inside, each with the place of its data. Of a list, only so many are drawn. */
export function childrenOf(v: unknown, data: Data, base: string, most = 500): { id: string; base: string; key: string }[] {
  if (Array.isArray(v)) return v.map((id, i) => ({ id: String(id), base, key: `${i} ${String(id)}` }));
  if (!isObject(v)) return [];
  const [id, place] = [String(v["componentId"]), placeOf(String(v["path"]), base)];
  const list = get(data, place);
  if (Array.isArray(list)) return list.slice(0, most).map((e, i) => ({ id, base: `${place}/${i}`, key: keyOf(e, i) }));
  return isObject(list) ? Object.keys(list).slice(0, most).map((k) => ({ id, base: `${place}/${k.replaceAll("~", "~0").replaceAll("/", "~1")}`, key: k })) : [];
}
/** What a control sends. */
export function contextOf(action: unknown, data: Data, base: string): { name: string; context: Record<string, unknown> } | undefined {
  const event = isObject(action) ? action["event"] : undefined;
  if (!isObject(event) || typeof event["name"] !== "string") return undefined;
  const context = isObject(event["context"]) ? event["context"] : {};
  return { name: event["name"], context: Object.fromEntries(Object.entries(context).map(([k, v]) => [k, value(v, data, base) ?? null])) };
}
export type Labelled = { label: string; value: unknown };
/** An object, or a list of `{label, value}`. */
export function labelled(v: unknown): Labelled[] {
  if (Array.isArray(v)) return v.filter(isObject).map((x) => ({ label: text(x["label"]), value: x["value"] }));
  return isObject(v) ? Object.entries(v).map(([label, value]) => ({ label, value })) : [];
}
export const rowsOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : []);
export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What was entered on this screen, and what the server had there at that moment. */
export type Entered = ReadonlyMap<string, { value: unknown; was: unknown }>;
/** After the server has sent new data: what it has changed itself counts more than what was entered. */
export function kept(entered: Entered, data: Data): Entered {
  const left = [...entered].filter(([place, e]) => {
    const now = get(data, place);
    return same(now, e.was) && !same(now, e.value);
  });
  return left.length === entered.size ? entered : new Map(left);
}
export const withEntered = (data: Data, entered: Entered): Data => [...entered].reduce((d, [place, e]) => set(d, place, e.value), data);
