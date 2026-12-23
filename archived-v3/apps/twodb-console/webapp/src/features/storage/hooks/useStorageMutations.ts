import { useCallback, useState } from "react";
import { storageApi, type StorageEntry, type StorageRoot } from "../../../lib/api";
import { errorMessage } from "../../../lib/format";

export interface UseStorageMutationsOptions {
  workspaceId: string;
  root: StorageRoot;
  prefix: string;
  reload: () => Promise<void>;
}

export interface UseStorageMutationsResult {
  /** Key (for deletes) or file name (for uploads) of the in-flight operation. */
  busyKey: string | null;
  error: string | null;
  upload: (files: FileList | File[]) => Promise<boolean>;
  remove: (entry: StorageEntry) => Promise<boolean>;
  clearError: () => void;
}

/** Upload / delete. Both reload the listing on success; uploads land in the folder currently open. */
export function useStorageMutations({ workspaceId, root, prefix, reload }: UseStorageMutationsOptions): UseStorageMutationsResult {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (!workspaceId || !list.length) return false;
      setBusyKey(list[0].name);
      setError(null);
      const failed: string[] = [];
      for (const file of list) {
        const key = `${prefix}${file.name}`;
        try {
          await storageApi.upload(workspaceId, root, key, file);
        } catch (cause) {
          failed.push(`${file.name}: ${errorMessage(cause, "upload failed")}`);
        }
      }
      await reload();
      setBusyKey(null);
      if (failed.length) {
        setError(failed.length === list.length ? failed.join(" · ") : `Uploaded with failures — ${failed.join(" · ")}`);
        return false;
      }
      return true;
    },
    [workspaceId, root, prefix, reload],
  );

  const remove = useCallback(
    async (entry: StorageEntry) => {
      setBusyKey(entry.key);
      setError(null);
      try {
        await storageApi.remove(workspaceId, root, entry.key);
        await reload();
        return true;
      } catch (cause) {
        setError(errorMessage(cause, "Unable to delete object"));
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [workspaceId, root, reload],
  );

  return { busyKey, error, upload, remove, clearError: () => setError(null) };
}

