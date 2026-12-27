// The fields of an answer or an input, as a list that people can write. A JSON Schema that says more than that is written as JSON.
export const KINDS = { string: "Text", number: "Number", boolean: "Yes or no", texts: "List of texts", enum: "One of", any: "Anything" } as const;
export type Kind = keyof typeof KINDS;
export interface FieldDef {
  name: string;
  kind: Kind;
  about: string;
  needed: boolean;
  /** Of `enum`. */
  options: string[];
}
type Schema = Record<string, unknown>;
const isObject = (v: unknown): v is Schema => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (o: Schema, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** Nothing: it says more than the list can show. */
export function readFields(schema: unknown): FieldDef[] | undefined {
  if (schema === null || schema === undefined) return [];
  if (!isObject(schema) || schema["type"] !== "object" || !only(schema, ["type", "properties", "required", "additionalProperties"]) || ![undefined, false].includes(schema["additionalProperties"] as undefined)) return undefined;
  const required = Array.isArray(schema["required"]) ? schema["required"] : [];
  const all: FieldDef[] = [];
  for (const [name, p] of Object.entries(isObject(schema["properties"]) ? schema["properties"] : {})) {
    if (!isObject(p)) return undefined;
    const { description = "", ...rest } = p;
    const kind = kindOf(rest);
    if (!kind || typeof description !== "string") return undefined;
    all.push({ name, kind, about: description, needed: required.includes(name), options: kind === "enum" ? (rest["enum"] as string[]) : [] });
  }
  return all;
}
function kindOf(p: Schema): Kind | undefined {
  if (!Object.keys(p).length) return "any";
  if (Array.isArray(p["enum"])) return only(p, ["type", "enum"]) && p["enum"].every((o) => typeof o === "string") ? "enum" : undefined;
  if (p["type"] === "array") return only(p, ["type", "items"]) && isObject(p["items"]) && p["items"]["type"] === "string" && only(p["items"], ["type"]) ? "texts" : undefined;
  if (!only(p, ["type"])) return undefined;
  return p["type"] === "integer" ? "number" : ["string", "number", "boolean"].includes(p["type"] as string) ? (p["type"] as Kind) : undefined;
}
export function writeFields(all: FieldDef[]): unknown {
  if (!all.length) return null;
  const one = (f: FieldDef): Schema => ({
    ...(f.kind === "any" ? {} : f.kind === "texts" ? { type: "array", items: { type: "string" } } : f.kind === "enum" ? { type: "string", enum: f.options } : { type: f.kind }),
    ...(f.about ? { description: f.about } : {}),
  });
  return { type: "object", properties: Object.fromEntries(all.map((f) => [f.name, one(f)])), required: all.filter((f) => f.needed).map((f) => f.name) };
}
