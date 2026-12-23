/** snake_case rows ↔ camelCase API objects. */

export const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const pad = (n: number) => String(n).padStart(2, "0");

function mapValue(key: string, v: unknown): unknown {
  if (v instanceof Date) {
    // pg parses `date` columns as local-midnight Dates; timestamptz as instants.
    if (key.endsWith("_date")) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    return v.toISOString();
  }
  // `estimate_points` is numeric → pg returns a string; convert to number.
  if (typeof v === "string" && key.startsWith("estimate_") && key !== "estimate_unit") {
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
  }
  return v;
}

export type Row = Record<string, any>;

export function toApi<T extends object = Record<string, any>>(row: Row | undefined | null): T {
  if (!row) return row as any;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = mapValue(k, v);
  return out as T;
}

export const toApiList = <T extends object = Record<string, any>>(rows: readonly Row[]): T[] => rows.map((r) => toApi<T>(r));

/** Pick `allowed` camelCase keys that are present (!== undefined) in `input`, returned snake_case. */
export const toColumns = (input: Record<string, unknown>, allowed: readonly string[]): Row => {
  const out: Row = {};
  for (const k of allowed) if (input[k] !== undefined) out[snake(k)] = input[k];
  return out;
};

export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
