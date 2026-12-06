import { useCallback, useEffect, useState } from "react";
import { useDispatchClient } from "../../../lib/dispatch-context.js";
import type { EnrollToken } from "../../../lib/dispatch-client.js";
import { useMountedRef } from "../../../lib/use-mounted.js";

/** Enrollment keys are loaded only when their route is opened. */
export function useEnrollTokens() {
  const client = useDispatchClient();
  const mounted = useMountedRef();
  const [tokens, setTokens] = useState<EnrollToken[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await client.enrollment.list();
      if (!mounted.current) return;
      setTokens(result);
      setError(null);
    } catch (cause) {
      if (mounted.current) setError((cause as Error).message);
    }
  }, [client, mounted]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = useCallback(
    async (input: { name?: string; expiresInDays?: number }) => {
      setBusy(true);
      try {
        const result = await client.enrollment.create(input);
        await refresh();
        return result;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        await client.enrollment.delete(id);
        await refresh();
      } catch (cause) {
        if (mounted.current) setError((cause as Error).message);
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted, refresh],
  );

  return { tokens, busy, error, refresh, create, remove };
}
