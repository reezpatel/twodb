import { useCallback, useMemo, useState } from "react";
import type { StorageEntry, StorageRoot } from "../../../lib/api";
import { useStorageData } from "./useStorageData";
import { useStorageMutations } from "./useStorageMutations";

/** Reads `prefix` and `root` from the URL so deep links, back/forward and reload all land on the same folder. */
export function readStorageLocation(): { prefix: string; root: StorageRoot } {
  const params = new URLSearchParams(window.location.search);
  const prefix = (params.get("prefix") ?? "").replace(/^\/+/, "").replace(/\/+$/, "");
  return { prefix: prefix ? `${prefix}/` : "", root: params.get("root") === "bucket" ? "bucket" : "workspace" };
}

/** Writes `prefix` and `root` back to the URL without touching the rest of the query string.
 *  pushState alone does not notify React, so a `popstate` is dispatched for the shell's location listener. */
export function writeStorageLocation(prefix: string, root: StorageRoot) {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const clean = prefix.replace(/^\/+/, "").replace(/\/+$/, "");
  if (clean) params.set("prefix", `${clean}/`);
  else params.delete("prefix");
  if (root === "bucket") params.set("root", "bucket");
  else params.delete("root");
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  window.history.pushState({}, "", next);
  window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
}

export interface UseStorageOptions {
  workspaceId: string;
  isSuperadmin: boolean;
  /** Location key from the shell — changes on pushState/popstate so this hook re-reads the URL. */
  locationKey: string;
}

/** Holding hook for StoragePage: URL-driven location, the delete confirmation, and the composed data/mutations. */
export function useStorage({ workspaceId, isSuperadmin, locationKey }: UseStorageOptions) {
  const location = useMemo(() => readStorageLocation(), [locationKey]);
  // A non-superadmin can type ?root=bucket by hand; the server refuses it, so don't even ask.
  const root: StorageRoot = location.root === "bucket" && isSuperadmin ? "bucket" : "workspace";
  const prefix = location.prefix;

  const data = useStorageData({ workspaceId, root, prefix });
  const mutations = useStorageMutations({ workspaceId, root, prefix, reload: data.reload });
  /** Key pending delete confirmation (two-click, like key revoke). */
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);

  const navigate = useCallback((nextPrefix: string) => {
    setConfirmingKey(null);
    writeStorageLocation(nextPrefix, root);
  }, [root]);
  const openFolder = useCallback((name: string) => navigate(`${prefix}${name}`), [navigate, prefix]);
  const openPrefix = useCallback((nextPrefix: string) => navigate(nextPrefix), [navigate]);
  const up = useCallback(() => navigate(prefix.split("/").slice(0, -2).join("/")), [navigate, prefix]);
  const switchRoot = useCallback(
    (next: StorageRoot) => {
      if (next === root) return;
      setConfirmingKey(null);
      writeStorageLocation("", next);
    },
    [root],
  );

  const confirmRemove = useCallback(
    async (entry: StorageEntry) => {
      if (await mutations.remove(entry)) setConfirmingKey(null);
    },
    [mutations],
  );

  // Breadcrumb segments: [prefix so far, label][]
  const crumbs = useMemo(() => {
    const segments = prefix.split("/").filter(Boolean);
    return segments.map((segment, index) => ({ prefix: `${segments.slice(0, index + 1).join("/")}/`, label: segment }));
  }, [prefix]);

  return {
    ...data,
    ...mutations,
    error: data.error ?? mutations.error,
    root,
    prefix,
    crumbs,
    canBrowseBucket: isSuperadmin,
    confirmingKey,
    openFolder,
    openPrefix,
    up,
    switchRoot,
    startRemove: setConfirmingKey,
    cancelRemove: () => setConfirmingKey(null),
    confirmRemove,
  };
}

export type StorageState = ReturnType<typeof useStorage>;

