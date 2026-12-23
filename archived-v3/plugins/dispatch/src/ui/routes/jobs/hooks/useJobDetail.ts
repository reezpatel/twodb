import { useCallback, useEffect, useRef, useState } from "react";
import { useDispatchClient } from "../../../lib/dispatch-context.js";
import type { Job, JobLogLine } from "../../../lib/dispatch-client.js";
import { useMountedRef } from "../../../lib/use-mounted.js";

const MAX_LOG_LINES = 5_000;

/** Buffered output plus cursor-based live follow and job lifecycle controls. */
export function useJobDetail(id: string) {
  const client = useDispatchClient();
  const mounted = useMountedRef();
  const [job, setJob] = useState<Job | null>(null);
  const [lines, setLines] = useState<JobLogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seenSeq = useRef(0);
  const request = useRef(0);
  const followCursor = useRef(0);

  const mergeLine = useCallback((line: JobLogLine) => {
    if (line.seq <= seenSeq.current) return;
    seenSeq.current = Math.max(seenSeq.current, line.seq);
    setLines((previous) => [...previous, line].slice(-MAX_LOG_LINES));
  }, []);

  const load = useCallback(async () => {
    const currentRequest = ++request.current;
    try {
      const [nextJob, tail] = await Promise.all([client.jobs.get(id), client.jobs.logs({ id, lines: 1000 })]);
      if (!mounted.current || currentRequest !== request.current) return;
      const nextLines = [...tail.lines].sort((a, b) => a.seq - b.seq).slice(-MAX_LOG_LINES);
      seenSeq.current = nextLines.reduce((cursor, line) => Math.max(cursor, line.seq), 0);
      followCursor.current = seenSeq.current;
      setJob(nextJob);
      setLines(nextLines);
      setError(null);
    } catch (cause) {
      if (mounted.current && currentRequest === request.current) setError((cause as Error).message);
    }
  }, [client, id, mounted]);

  useEffect(() => {
    seenSeq.current = 0;
    followCursor.current = 0;
    setJob(null);
    setLines([]);
    setError(null);
    setInputError(null);
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    return client.tailFollow(
      id,
      (line) => {
        followCursor.current = Math.max(followCursor.current, line.seq);
        mergeLine(line);
      },
      (status, exitCode) => {
        if (!mounted.current) return;
        setJob((current) => (current ? { ...current, status, exitCode, endedAt: current.endedAt ?? new Date().toISOString() } : current));
        setError(null);
      },
      {
        onError: (cause) => {
          if (mounted.current) setError(cause.message);
        },
        afterSeq: followCursor.current,
      },
    );
  }, [client, id, job?.status, mergeLine, mounted]);

  const sendInput = useCallback(
    async (input: { data?: string; eof?: boolean }) => {
      setInputError(null);
      try {
        await client.jobs.input(id, input);
      } catch (cause) {
        if (mounted.current) setInputError((cause as Error).message);
      }
    },
    [client, id, mounted],
  );

  const terminate = useCallback(async () => {
    setBusy(true);
    try {
      const terminated = await client.jobs.terminate(id);
      if (mounted.current) setJob(terminated);
      await load();
    } catch (cause) {
      if (mounted.current) setError((cause as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [client, id, load, mounted]);

  return { job, lines, error, inputError, busy, sendInput, terminate, reload: load };
}
