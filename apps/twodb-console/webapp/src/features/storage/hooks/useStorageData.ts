import { useCallback, useEffect, useState } from "react";
import { storageApi, type StorageEntry, type StorageInfo, type StorageListing, type StorageRoot } from "../../../lib/api";
import { errorMessage } from "../../../lib/format";

export interface UseStorageDataResult {
  info: StorageInfo | null;
  listing: StorageListing | null;
  loading: boolean;
  /** True while a "Load more" page is being appended (the current rows stay visible). */
  loadingMore: boolean;
  error: string | null;
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
}

export interface StorageListOptions {
  workspaceId: string;
  root: StorageRoot;
  prefix: string;
}

/** Lists one folder. Info is fetched once per (workspace, root); the listing re-runs on every prefix change. */
export function useStorageData({ workspaceId, root, prefix }: StorageListOptions): UseStorageDataResult {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [listing, setListing] = useState<StorageListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInfo = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setInfo(await storageApi.info(workspaceId, root));
    } catch (cause) {
      setError(errorMessage(cause, "Unable to load storage info"));
    }
  }, [workspaceId, root]);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      setListing(await storageApi.list(workspaceId, root, prefix));
    } catch (cause) {
      setError(errorMessage(cause, "Unable to list objects"));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, root, prefix]);

  useEffect(() => {
    setInfo(null);
    void loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    setListing(null);
    void load();
  }, [load]);

  const reload = useCallback(async () => {
    await Promise.all([loadInfo(), load()]);
  }, [loadInfo, load]);

  const loadMore = useCallback(async () => {
    if (!workspaceId || !listing?.nextCursor) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await storageApi.list(workspaceId, root, prefix, listing.nextCursor);
      // De-dupe on key: S3 pages never overlap, but a concurrent upload can shift the page boundary.
      const seen = new Set(listing.objects.map((object) => object.key));
      setListing({
        ...next,
        folders: [...new Set([...listing.folders, ...next.folders])],
        objects: [...listing.objects, ...next.objects.filter((object) => !seen.has(object.key))],
      });
    } catch (cause) {
      setError(errorMessage(cause, "Unable to load more objects"));
    } finally {
      setLoadingMore(false);
    }
  }, [workspaceId, listing, root, prefix]);

  return { info, listing, loading, loadingMore, error, reload, loadMore };
}

