import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useMemo } from "react";
import type { FieldConfig, UserFieldType, ViewConfig, ViewType } from "../../shared/model.js";
import { useKeypad } from "./keypad-context.js";
import { type RecordPatch, type RowQueryInput } from "./api.js";

import { keys } from "./query-keys.js";
export { keys };

const useApi = () => useKeypad().api;

/** Spaces of the workspace (names from the console). */
export const useSpaces = () => {
  const api = useApi();
  return useQuery({ queryKey: keys.spaces(), queryFn: () => api.spaces(), staleTime: 60_000 });
};

/**
 * Sidebar trees for the given Spaces (`undefined` → every Space the actor may read; the server picks).
 * Keyed by the Space list so switching the console's Space scope refetches.
 */
export const useTree = (spaceIds?: readonly string[], options: { enabled?: boolean } = {}) => {
  const api = useApi();
  const scopeKey = spaceIds ? [...spaceIds].sort().join(",") : "*";
  return useQuery({
    queryKey: keys.tree(scopeKey),
    queryFn: () => api.tree(spaceIds?.length ? { spaceIds: [...spaceIds] } : {}),
    enabled: options.enabled ?? true,
    // the previous Space's tree stays on screen while the next one loads (no empty flash)
    placeholderData: keepPreviousData,
  });
};
export const useChildren = (id: string, enabled: boolean) => {
  const api = useApi();
  return useQuery({ queryKey: keys.children(id), queryFn: () => api.children(id), enabled });
};
export const useRecord = (id: string | null | undefined) => {
  const api = useApi();
  return useQuery({ queryKey: keys.record(id ?? ""), queryFn: () => api.record(id!), enabled: !!id });
};
export const useDatabase = (id: string | null | undefined) => {
  const api = useApi();
  return useQuery({ queryKey: keys.database(id ?? ""), queryFn: () => api.database(id!), enabled: !!id });
};
export const useRows = (id: string | null | undefined, q: RowQueryInput) => {
  const api = useApi();
  return useQuery({ queryKey: keys.rows(id ?? "", q), queryFn: () => api.query(id!, q), enabled: !!id, placeholderData: keepPreviousData });
};
export const useBacklinks = (id: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.backlinks(id), queryFn: () => api.backlinks(id) });
};
/** Trash of the given Spaces (default: every Space in scope). */
export const useTrash = (spaceIds?: readonly string[]) => {
  const api = useApi();
  const scopeKey = spaceIds ? [...spaceIds].sort().join(",") : "*";
  return useQuery({ queryKey: keys.trash(scopeKey), queryFn: () => api.trashList(spaceIds) });
};

/** All writes + the cache invalidation each one implies. */
export function useGarden() {
  const qc = useQueryClient();
  const { api, activeSpaceId } = useKeypad();
  return useMemo(() => {
    const inv = (...k: readonly unknown[][]) => Promise.all(k.map((queryKey) => qc.invalidateQueries({ queryKey })));
    const structure = () => inv(["tree"], ["children"]);
    return {
      /** Root pages/databases land in the active Space unless the caller names one; a parent's Space always wins. */
      async createPage(b: { parentId?: string | null; spaceId?: string | null; title?: string; values?: Record<string, unknown> }) {
        const page = await api.createPage({ spaceId: activeSpaceId, ...b });
        await Promise.all([structure(), inv(["rows", page.databaseId!])]);
        return page;
      },
      async createDatabase(b: { parentId?: string | null; spaceId?: string | null; title?: string; inline?: boolean }) {
        const d = await api.createDatabase({ spaceId: activeSpaceId, ...b });
        await structure();
        return d;
      },
      async patchRecord(id: string, b: RecordPatch, opts: { quiet?: boolean } = {}) {
        await api.patchRecord(id, b);
        if (opts.quiet) return; // content autosave: nothing else displays it
        const visual = b.title !== undefined || b.icon !== undefined || b.isFavorite !== undefined || b.parentId !== undefined || b.position !== undefined;
        await Promise.all([inv(["record", id]), visual ? Promise.all([structure(), inv(["rows"]), inv(["record"])]) : null]);
      },
      async setValues(id: string, values: Record<string, unknown>) {
        const rec = await api.setValues(id, values);
        qc.setQueryData(keys.record(id), rec);
        await inv(["rows"], ["record"]);
        if ("title" in values) await structure();
        return rec;
      },
      async trash(id: string) {
        await api.trash(id);
        await Promise.all([structure(), inv(["rows"]), inv(["trash"]), inv(["record", id])]);
      },
      async restore(id: string) {
        await api.restore(id);
        await Promise.all([structure(), inv(["rows"]), inv(["trash"]), inv(["record"])]);
      },
      async deleteForever(id: string) {
        await api.deleteForever(id);
        await inv(["trash"]);
      },
      async emptyTrash(spaceIds?: readonly string[]) {
        await api.emptyTrash(spaceIds);
        await inv(["trash"]);
      },
      async createField(
        dbId: string,
        b: { name: string; type: UserFieldType; config?: FieldConfig; twoWay?: boolean; reverseName?: string; position?: number },
      ) {
        const f = await api.createField(dbId, b);
        await inv(["database"], ["rows"], ["record"]);
        return f;
      },
      async patchField(id: string, b: { name?: string; type?: UserFieldType; config?: FieldConfig; position?: number }) {
        const f = await api.patchField(id, b);
        await inv(["database"], ["rows"], ["record"]);
        return f;
      },
      async deleteField(id: string) {
        await api.deleteField(id);
        await inv(["database"], ["rows"], ["record"]);
      },
      async createView(dbId: string, b: { name: string; type: ViewType; config?: ViewConfig }) {
        const v = await api.createView(dbId, b);
        await inv(["database", dbId]);
        return v;
      },
      async patchView(dbId: string, id: string, b: { name?: string; type?: ViewType; config?: ViewConfig; position?: number }) {
        // optimistic: views drive what's on screen, keep it snappy
        qc.setQueryData(keys.database(dbId), (old: Awaited<ReturnType<typeof api.database>> | undefined) =>
          old ? { ...old, views: old.views.map((v) => (v.id === id ? { ...v, ...b, config: b.config ?? v.config } : v)) } : old,
        );
        const v = await api.patchView(id, b);
        await inv(["database", dbId], ["rows", dbId]);
        return v;
      },
      async duplicateView(dbId: string, id: string) {
        const v = await api.duplicateView(id);
        await inv(["database", dbId]);
        return v;
      },
      async deleteView(dbId: string, id: string) {
        await api.deleteView(id);
        await inv(["database", dbId]);
      },
    };
  }, [qc, api, activeSpaceId]);
}

export type Garden = ReturnType<typeof useGarden>;
