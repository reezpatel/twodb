import { useCallback, useEffect, useState } from "react";
import type { DispatchClient, Runner } from "../../../lib/dispatch-client.js";
import { useMountedRef } from "../../../lib/use-mounted.js";

/** Shared runner registry, including the create-key and revoke workflows. */
export function useRunners(client: DispatchClient) {
  const [runners, setRunners] = useState<Runner[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMountedRef();

  const refresh = useCallback(async () => {
    try {
      const result = await client.runners.list();
      if (!mounted.current) return;
      setRunners(result);
      setError(null);
    } catch (cause) {
      if (mounted.current) setError((cause as Error).message);
    }
  }, [client, mounted]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const create = useCallback(
    async (input: { name?: string }) => {
      setBusy(true);
      try {
        const result = await client.runners.create(input);
        await refresh();
        return result;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted, refresh],
  );

  const remove = useCallback(
    async (name: string) => {
      setBusy(true);
      try {
        await client.runners.delete(name);
        await refresh();
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted, refresh],
  );

  return { runners, busy, error, refresh, create, remove };
}
