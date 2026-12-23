/** Query keys. The console remounts the plugin view (new QueryClient) when the Space selection changes. */
export const keys = {
  spaces: () => ["spaces"] as const,
  /** `scopeKey`: the sorted Space list the trees were loaded for ("*" = server-chosen). */
  tree: (scopeKey: string) => ["tree", scopeKey] as const,
  children: (id: string) => ["children", id] as const,
  record: (id: string) => ["record", id] as const,
  database: (id: string) => ["database", id] as const,
  rows: (id: string, q?: unknown) => (q === undefined ? (["rows", id] as const) : (["rows", id, q] as const)),
  backlinks: (id: string) => ["backlinks", id] as const,
  /** `scopeKey`: the sorted Space list ("*" = every Space in scope). */
  trash: (scopeKey: string) => ["trash", scopeKey] as const,
};
