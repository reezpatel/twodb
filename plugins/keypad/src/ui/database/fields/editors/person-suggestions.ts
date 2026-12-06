/** Person values are free-text names (text[]); suggestions come from what the current view already shows. */
export function personSuggestions(rows: readonly { values: Record<string, unknown> }[], fieldId: string): string[] {
  const names = new Set<string>();
  for (const r of rows) {
    const v = r.values[fieldId];
    for (const n of Array.isArray(v) ? v : []) if (typeof n === "string" && n.trim()) names.add(n);
  }
  return [...names].sort();
}
