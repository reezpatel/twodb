/** Reading a JSON Schema, as schemars 1 writes it, and choosing the control for each field. Without React. */
import type { JsonPart } from "./json.ts";

export interface JsonSchema {
  $ref?: string;
  $defs?: Record<string, JsonSchema | boolean>;
  definitions?: Record<string, JsonSchema | boolean>;
  type?: string | string[];
  title?: string;
  description?: string;
  format?: string;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  anyOf?: (JsonSchema | boolean)[];
  oneOf?: (JsonSchema | boolean)[];
  allOf?: (JsonSchema | boolean)[];
  properties?: Record<string, JsonSchema | boolean>;
  required?: string[];
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema | boolean;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  [key: string]: unknown;
}
export interface SchemaOption {
  value: unknown;
  name: string;
  about?: string;
}
export interface SchemaCase {
  value: string;
  name: string;
  about?: string;
  /** Without the tag. */
  schema: JsonSchema;
}
export type SchemaControl =
  | { kind: "text"; format?: string }
  | { kind: "number"; whole: boolean; least?: number; most?: number }
  | { kind: "yesno" }
  | { kind: "pick"; options: SchemaOption[] }
  | { kind: "cases"; tag: string; cases: SchemaCase[] }
  | { kind: "object"; rest: JsonSchema | undefined }
  | { kind: "map"; value: JsonSchema }
  | { kind: "list"; item: JsonSchema }
  /** Everything else. `texts`: a text is allowed there too. */
  | { kind: "json"; texts: boolean };
export interface SchemaField {
  /** With all references followed. */
  schema: JsonSchema;
  control: SchemaControl;
  /** It can be `null`. */
  empty: boolean;
}

const plain = (s: JsonSchema | boolean | undefined): JsonSchema => (typeof s === "object" ? s : {});
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Both count; what is written directly at the field wins. */
function joined(a: JsonSchema, b: JsonSchema): JsonSchema {
  const out: JsonSchema = { ...a, ...b };
  if (a.properties && b.properties) out.properties = { ...a.properties, ...b.properties };
  if (a.required && b.required) out.required = [...new Set([...a.required, ...b.required])];
  return out;
}
/** Follows `$ref` and `allOf`. */
export function resolved(s: JsonSchema | boolean | undefined, root: JsonSchema, seen: readonly string[] = []): JsonSchema {
  let { $ref, allOf, ...own } = plain(s);
  if (typeof $ref === "string" && $ref.startsWith("#") && !seen.includes($ref)) {
    let at: unknown = root;
    for (const p of $ref.slice(1).split("/").filter(Boolean)) at = (at as Record<string, unknown> | undefined)?.[decodeURIComponent(p).replace(/~1/g, "/").replace(/~0/g, "~")];
    if (at && typeof at === "object") own = joined(resolved(at as JsonSchema, root, [...seen, $ref]), own);
  }
  for (const part of allOf ?? []) own = joined(resolved(part, root, seen), own);
  return own;
}

const typesOf = (s: JsonSchema) => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []);
const isNull = (s: JsonSchema) => s.type === "null" || (has(s, "const") && s.const === null);
/** `add_labels` is "Add labels". */
export function nameOf(key: string): string {
  const t = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return t ? t[0]!.toUpperCase() + t.slice(1) : key;
}
const nameOfValue = (v: unknown) => (typeof v === "string" ? nameOf(v) : JSON.stringify(v));

/** The values that this allows, if it is only a list of them. */
function optionsOf(s: JsonSchema): SchemaOption[] | undefined {
  if (has(s, "const")) return [{ value: s.const, name: s.title ?? nameOfValue(s.const), about: s.description }];
  if (s.enum) return s.enum.filter((v) => v !== null).map((value) => ({ value, name: nameOfValue(value), about: s.enum!.length === 1 ? s.description : undefined }));
  return undefined;
}
function casesOf(all: JsonSchema[], root: JsonSchema): SchemaControl | undefined {
  const fixed = (s: JsonSchema, k: string) => {
    const p = resolved(s.properties?.[k], root);
    return has(p, "const") ? p.const : p.enum?.length === 1 ? p.enum[0] : undefined;
  };
  const tag = Object.keys(all[0]?.properties ?? {}).find((k) => all.every((s) => typeof fixed(s, k) === "string"));
  if (tag === undefined) return undefined;
  const cases = all.map((s): SchemaCase => {
    const value = fixed(s, tag) as string;
    const { [tag]: _, ...properties } = s.properties!;
    return { value, name: s.title ?? nameOf(value), about: s.description, schema: { ...s, properties, required: s.required?.filter((k) => k !== tag) } };
  });
  return new Set(cases.map((c) => c.value)).size === cases.length ? { kind: "cases", tag, cases } : undefined;
}

export function fieldOf(schema: JsonSchema | boolean | undefined, root: JsonSchema): SchemaField {
  let s = resolved(schema, root);
  let empty = isNull(s) || (Array.isArray(s.type) && s.type.includes("null")) || !!s.enum?.includes(null);
  // An optional one is `anyOf: [it, null]`. It may be in there more than once.
  for (let i = 0; i < 8; i++) {
    const several = s.anyOf ?? s.oneOf;
    if (!several) break;
    const all = several.map((x) => resolved(x, root));
    const some = all.filter((x) => !isNull(x));
    empty ||= some.length < all.length || all.some((x) => typesOf(x).includes("null"));
    const { anyOf: _, oneOf: __, ...own } = s;
    if (some.length !== 1) {
      s = { ...own, oneOf: some };
      break;
    }
    s = joined(some[0]!, own);
  }
  return { schema: s, control: controlOf(s, root), empty };
}
function controlOf(s: JsonSchema, root: JsonSchema): SchemaControl {
  if (s.oneOf) {
    const all = s.oneOf as JsonSchema[];
    const options = all.map(optionsOf);
    if (options.length && options.every((o) => o)) return { kind: "pick", options: options.flatMap((o) => o!) };
    // Fields that are beside the cases belong to all of them.
    const cases = casesOf(s.properties ? all.map((x) => joined({ properties: s.properties, required: s.required }, x)) : all, root);
    return cases ?? { kind: "json", texts: all.some((x) => typesOf(x).includes("string")) };
  }
  const options = optionsOf(s);
  if (options) return options.length ? { kind: "pick", options } : { kind: "json", texts: true };
  const types = typesOf(s).filter((t) => t !== "null");
  if (types.length > 1) return { kind: "json", texts: types.includes("string") };
  switch (types[0] ?? (s.properties ? "object" : s.items ? "array" : undefined)) {
    case "string":
      return { kind: "text", format: s.format };
    case "integer":
    case "number":
      return { kind: "number", whole: types[0] === "integer", least: s.minimum, most: s.maximum };
    case "boolean":
      return { kind: "yesno" };
    case "array":
      return s.items === undefined || Array.isArray(s.items) ? { kind: "json", texts: false } : { kind: "list", item: plain(s.items) };
    case "object": {
      const rest = s.additionalProperties;
      if (s.properties && Object.keys(s.properties).length) return { kind: "object", rest: typeof rest === "object" ? rest : undefined };
      return rest === false ? { kind: "object", rest: undefined } : typeof rest === "object" || rest === true ? { kind: "map", value: plain(rest) } : { kind: "json", texts: false };
    }
    default:
      return { kind: "json", texts: types.length === 0 };
  }
}

export interface SchemaEntry {
  key: string;
  schema: JsonSchema | boolean;
  required: boolean;
}
/** The fields of an object, those that are needed first. */
export function entriesOf(s: JsonSchema): SchemaEntry[] {
  const all = Object.entries(s.properties ?? {}).map(([key, schema]) => ({ key, schema, required: !!s.required?.includes(key) }));
  return [...all.filter((e) => e.required), ...all.filter((e) => !e.required)];
}
/** What a new one begins with, e.g. in a list. Only what is needed, and only where it is clear. */
export function startOf(schema: JsonSchema | boolean | undefined, root: JsonSchema, depth = 0): unknown {
  const { schema: s, control, empty } = fieldOf(schema, root);
  if (has(s, "default") && s.default !== null) return s.default;
  if (empty) return null;
  switch (control.kind) {
    case "text":
      return "";
    case "list":
      return [];
    case "map":
      return {};
    case "yesno":
      return false;
    case "pick":
      return control.options.length === 1 ? control.options[0]!.value : undefined;
    case "cases":
      return startOfCase(control, control.cases[0]!, {}, root, depth);
    case "object":
      return depth > 8 ? {} : startOfFields(s, root, depth);
    default:
      return undefined;
  }
}
/** For a new entry of a list or a map: where anything is possible, a text, as most people write one. */
export function startOfItem(schema: JsonSchema | boolean | undefined, root: JsonSchema): unknown {
  const { control } = fieldOf(schema, root);
  return startOf(schema, root) ?? (control.kind === "json" && control.texts ? "" : null);
}
function startOfFields(s: JsonSchema, root: JsonSchema, depth: number): Record<string, unknown> {
  return Object.fromEntries(entriesOf(s).flatMap((e) => {
    const v = e.required ? startOf(e.schema, root, depth + 1) : undefined;
    return v === undefined || v === null ? [] : [[e.key, v]];
  }));
}
/** Another case. What both have stays, and what nobody knows. */
export function startOfCase(control: { tag: string; cases: SchemaCase[] }, to: SchemaCase, old: unknown, root: JsonSchema, depth = 0): Record<string, unknown> {
  const before = isObject(old) ? old : {};
  const last = control.cases.find((c) => c.value === before[control.tag])?.schema.properties ?? {};
  const known = to.schema.properties ?? {};
  const kept = Object.entries(before).filter(([k]) => k !== control.tag && (has(known, k) || !has(last, k)));
  return { [control.tag]: to.value, ...(depth > 8 ? {} : startOfFields(to.schema, root, depth)), ...Object.fromEntries(kept) };
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `input.labels.0`: how the server names a place. */
export const pathOf = (parts: readonly JsonPart[]) => parts.join(".");

export function getAt(value: unknown, parts: readonly JsonPart[]): unknown {
  let v = value;
  for (const p of parts) {
    if (typeof v !== "object" || v === null || !has(v, String(p))) return undefined;
    v = (v as Record<JsonPart, unknown>)[p];
  }
  return v;
}
/** A copy with this value there. `undefined` takes the field away. Everything else stays as it is. */
export function setAt(value: unknown, parts: readonly JsonPart[], next: unknown): unknown {
  const [p, ...rest] = parts;
  if (p === undefined) return next;
  if (typeof p === "number") {
    const list = Array.isArray(value) ? [...value] : [];
    if (next === undefined && !rest.length) list.splice(p, 1);
    else list[p] = setAt(list[p], rest, next);
    return list;
  }
  const { [p]: old, ...others } = isObject(value) ? value : ({} as Record<string, unknown>);
  const v = setAt(old, rest, next);
  if (v === undefined) return others;
  // At the same place as before.
  return isObject(value) && has(value, p) ? Object.fromEntries(Object.entries(value).map(([k, x]) => [k, k === p ? v : x])) : { ...others, [p]: v };
}
/** Another name for a field, at the same place. Undefined if there is one already. */
export function renamed(value: Record<string, unknown>, from: string, to: string): Record<string, unknown> | undefined {
  if (from === to) return value;
  if (has(value, to)) return undefined;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k === from ? to : k, v]));
}
/** A number, or what is wrong with it. */
export function numberFrom(text: string, c: { whole: boolean; least?: number; most?: number }): number | string {
  const t = text.trim();
  const n = Number(t);
  if (!t || !Number.isFinite(n)) return "This is not a number.";
  if (c.whole && !Number.isInteger(n)) return "Only whole numbers.";
  if (c.whole && !Number.isSafeInteger(n)) return "This number is too large.";
  if (c.least !== undefined && n < c.least) return `At least ${c.least}.`;
  if (c.most !== undefined && n > c.most) return `At most ${c.most}.`;
  return n;
}

export interface SchemaError {
  /** Such as `input.title` or `input.labels.0`. */
  path: string;
  text: string;
  /** Only a hint. */
  hint?: boolean;
}
/** Those of this field. `deep`: also of what is in it, if that is not shown on its own. */
export function errorsAt(errors: readonly SchemaError[], path: string, deep: boolean): SchemaError[] {
  return errors.filter((e) => e.path === path || (deep && (path === "" || e.path.startsWith(`${path}.`) || e.path.startsWith(`${path}[`))));
}

/** Whether the control can show this value. Otherwise it is shown as a text. */
export function fits(c: SchemaControl, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  switch (c.kind) {
    case "text":
      return typeof v === "string";
    case "number":
      return typeof v === "number" || (typeof v === "string" && !v.includes("{{"));
    case "yesno":
      return typeof v === "boolean";
    case "pick":
      return c.options.some((o) => o.value === v);
    case "cases":
    case "object":
    case "map":
      return isObject(v);
    case "list":
      return Array.isArray(v);
    case "json":
      return typeof v !== "string";
  }
}
