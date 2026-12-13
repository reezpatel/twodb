import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw, Square } from "lucide-react";
import { Alert, Button, CommandBlock, Dialog, DialogContent, DialogDescription, DialogTitle, TerminalLog, type TerminalLine } from "@twodb/blocks";
import { artisanClient, type SessionJob } from "../../../lib/decode-client.js";
import type { JobRow } from "../hooks/useSessionSide.js";

const POLL_MS = 2_000;
const MAX_LINES = 5_000;

const isRunning = (status: string) => status === "running" || status === "queued";

const duration = (startedAt: string | null, endedAt: string | null) => {
  if (!startedAt) return null;
  const end = endedAt ? new Date(endedAt).getTime() : Date.now();
  const ms = end - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

export interface JobDialogProps {
  sessionId: string;
  job: JobRow;
  onClose: () => void;
  /** Tell the sidebar to re-read its job list (after terminate / resend / a job finishing). */
  onChanged: () => void;
}

/**
 * One background job in full: the exact command, its output (followed live while it runs),
 * Terminate for a running job, and Resend — which starts a clone (a new job with the same
 * command) instead of restarting this one, so this job's output stays readable.
 */
export function JobDialog({ sessionId, job, onClose, onChanged }: JobDialogProps) {
  const [detail, setDetail] = useState<SessionJob>({
    id: job.id,
    runnerId: "",
    command: job.command,
    status: job.status,
    exitCode: job.exitCode,
    startedAt: job.startedAt ?? null,
    endedAt: job.endedAt ?? null,
  });
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"terminate" | "resend" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cursor = useRef(0);
  const mounted = useRef(true);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const jobId = job.id;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Job + its latest output; called on open. */
  const load = useCallback(async () => {
    try {
      const [got, logs] = await Promise.all([
        artisanClient.getJob(sessionId, jobId),
        artisanClient.jobLogs(sessionId, jobId, { afterSeq: 0 }),
      ]);
      if (!mounted.current) return;
      const sorted = [...logs.lines].sort((a, b) => a.seq - b.seq).slice(-MAX_LINES);
      cursor.current = sorted.reduce((max, l) => Math.max(max, l.seq), 0);
      setDetail(got.job);
      setLines(sorted);
      setError(null);
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    }
  }, [sessionId, jobId]);

  useEffect(() => {
    cursor.current = 0;
    setLines([]);
    void load();
  }, [load]);

  // While the job runs: pull new output and keep the status fresh. Stops on a terminal status.
  useEffect(() => {
    if (!isRunning(detail.status)) return;
    const tick = async () => {
      try {
        const page = await artisanClient.jobLogs(sessionId, jobId, { afterSeq: cursor.current });
        if (!mounted.current) return;
        if (page.lines.length) {
          cursor.current = page.lines.reduce((max, l) => Math.max(max, l.seq), cursor.current);
          setLines((prev) => [...prev, ...page.lines].slice(-MAX_LINES));
        }
        const { job: fresh } = await artisanClient.getJob(sessionId, jobId);
        if (!mounted.current) return;
        setDetail(fresh);
        if (!isRunning(fresh.status)) changed.current();
      } catch {
        // transient — the next tick retries
      }
    };
    const t = setInterval(() => void tick(), POLL_MS);
    return () => clearInterval(t);
  }, [detail.status, sessionId, jobId]);

  const terminate = async () => {
    setBusy("terminate");
    setError(null);
    setNotice(null);
    try {
      const res = await artisanClient.terminateJob(sessionId, jobId);
      if (!res.ok) setError(res.error ?? "The job is not running any more.");
      else setNotice("Terminate signal sent.");
      if (res.job) setDetail(res.job);
      changed.current();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const resend = async () => {
    setBusy("resend");
    setError(null);
    setNotice(null);
    try {
      const res = await artisanClient.resendJob(sessionId, jobId);
      setNotice(`Started a new job (${res.job.id.slice(0, 8)}) with the same command.`);
      changed.current();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const running = isRunning(detail.status);
  const took = duration(detail.startedAt, detail.endedAt);

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent size="lg" className="flex max-h-[85dvh] flex-col gap-3">
        <div className="grid gap-1 pr-8">
          <DialogTitle>Background job</DialogTitle>
          <DialogDescription className="font-mono text-[11px]">
            {detail.status}
            {detail.exitCode !== null && !running ? ` · exit ${detail.exitCode}` : ""}
            {took ? ` · ${took}` : ""} · {jobId.slice(0, 8)}
          </DialogDescription>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-3">
            <CommandBlock command={detail.command} copyLabel="Copy command" />
            {error ? <Alert tone="danger">{error}</Alert> : null}
            {notice ? <Alert tone="info">{notice}</Alert> : null}
            <TerminalLog lines={lines} running={running} emptyText={running ? "Waiting for output…" : "This job wrote no output."} ariaLabel="Job output" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-outline pt-3">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button variant="outlineDanger" disabled={!running || busy !== null} onClick={() => void terminate()} title="Send SIGTERM to this job">
            {busy === "terminate" ? <Loader2 className="animate-spin" /> : <Square />} Terminate
          </Button>
          <Button variant="secondary" disabled={busy !== null} onClick={() => void resend()} title="Start a new job with the same command">
            {busy === "resend" ? <Loader2 className="animate-spin" /> : <RotateCcw />} Resend
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

