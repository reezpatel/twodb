import { useCallback, useEffect, useState } from "react";
import type { AccessKeyDto, AppOverrideDto, BackendDto, BackendType, VirtualStorageDto } from "../lib/drive-client";
import { useDrive } from "./useDrive";

/** Business hook: backend create/delete/test. */
export function useBackends() {
  const { client, refreshTree } = useDrive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = useCallback(
    async (input: { name: string; type: BackendType; config: Record<string, unknown> }) => {
      setBusy(true);
      setError(null);
      try {
        await client.createBackend(input);
        await refreshTree();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, refreshTree],
  );

  const remove = useCallback(
    async (id: string) => {
      await client.deleteBackend(id);
      await refreshTree();
    },
    [client, refreshTree],
  );

  const test = useCallback((id: string) => client.testBackend(id), [client]);

  return { create, remove, test, busy, error };
}

/** Business hook: virtual storage create/delete + default selection. */
export function useStorages() {
  const { client, refreshTree } = useDrive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = useCallback(
    async (input: { name: string; backendId?: string; setAsDefault?: boolean }) => {
      setBusy(true);
      setError(null);
      try {
        await client.createStorage(input);
        await refreshTree();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, refreshTree],
  );

  const remove = useCallback(
    async (id: string, hardDelete: boolean) => {
      await client.deleteStorage(id, hardDelete);
      await refreshTree();
    },
    [client, refreshTree],
  );

  const setDefault = useCallback(
    async (id: string | null) => {
      await client.setDefaultStorage(id);
      await refreshTree();
    },
    [client, refreshTree],
  );

  return { create, remove, setDefault, busy, error };
}

/** Business hook: the current virtual storage's access keys (S3 API creds). */
export function useAccessKeys(storageId: string | null) {
  const { client } = useDrive();
  const [keys, setKeys] = useState<AccessKeyDto[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!storageId) return setKeys([]);
    setLoading(true);
    try {
      setKeys((await client.listAccessKeys(storageId)).keys);
    } finally {
      setLoading(false);
    }
  }, [client, storageId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = useCallback(
    async (label?: string) => {
      if (!storageId) throw new Error("no storage selected");
      const created = await client.createAccessKey(storageId, label);
      await refresh();
      return created;
    },
    [client, storageId, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!storageId) return;
      await client.deleteAccessKey(storageId, id);
      await refresh();
    },
    [client, storageId, refresh],
  );

  return { keys, loading, refresh, create, remove };
}

/** Business hook: app overrides (app identifier → virtual storage). */
export function useAppOverrides() {
  const { client } = useDrive();
  const [overrides, setOverrides] = useState<AppOverrideDto[]>([]);

  const refresh = useCallback(async () => {
    setOverrides((await client.listAppOverrides()).overrides);
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setOverride = useCallback(
    async (appId: string, virtualStorageId: string | null) => {
      await client.setAppOverride(appId, virtualStorageId);
      await refresh();
    },
    [client, refresh],
  );

  return { overrides, refresh, setOverride };
}

export type { BackendDto, VirtualStorageDto };
