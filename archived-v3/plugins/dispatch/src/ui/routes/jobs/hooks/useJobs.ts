import { useCallback, useEffect, useState } from "react";
import type { CreateJobInput, DispatchClient, Job, ListJobsInput } from "../../../lib/dispatch-client.js";
import { useMountedRef } from "../../../lib/use-mounted.js";

/** Shared job list; detail output is intentionally fetched only on demand. */
export function useJobs(client: DispatchClient, filter: ListJobsInput = {}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMountedRef();
  const resourceId = filter.resourceId;
  const runnerId = filter.runnerId;
  const status = filter.status;

  const refresh = useCallback(async () => {
    try {
      const result = await client.jobs.list({ resourceId, runnerId, status });
      if (!mounted.current) return;
      setJobs(result);
      setError(null);
    } catch (cause) {
      if (mounted.current) setError((cause as Error).message);
    }
  }, [client, mounted, resourceId, runnerId, status]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const create = useCallback(
    async (input: CreateJobInput) => {
      setBusy(true);
      try {
        const job = await client.jobs.create(input);
        await refresh();
        return job;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted, refresh],
  );

  const terminate = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        return await client.jobs.terminate(id);
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, mounted],
  );

  return { jobs, busy, error, refresh, create, terminate };
}
