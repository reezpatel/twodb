import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, RefreshCw, Square } from "lucide-react";
import { Button, Input } from "@twodb/blocks";
import { Badge } from "../../../lib/badge.js";
import type { Job, JobLogLine } from "../../../lib/dispatch-client.js";

export interface JobDetailPanelProps {
  job: Job | null;
  lines: JobLogLine[];
  error: string | null;
  inputError: string | null;
  busy: boolean;
  sendInput: (input: { data?: string; eof?: boolean }) => Promise<void>;
  terminate: () => Promise<void>;
  reload: () => Promise<void>;
}

export function JobDetailPanel(props: JobDetailPanelProps) {
  const [input, setInput] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = logRef.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    if (nearBottom) element.scrollTop = element.scrollHeight;
  }, [props.lines.length]);

  if (props.error && !props.job)
    return (
      <p className="dispatch-error" role="alert">
        {props.error}
      </p>
    );
  if (!props.job)
    return (
      <div className="dispatch-loading" role="status">
        <span /> Loading job…
      </div>
    );

  const job = props.job;
  const running = job.status === "running";
  const send = () => {
    if (!input) return;
    void props.sendInput({ data: `${input}\n` });
    setInput("");
  };

  return (
    <div className="dispatch-stack">
      <div className="dispatch-job-summary">
        <div className="dispatch-job-title">
          <Badge tone={running ? "info" : job.status === "completed" ? "success" : job.status === "failed" ? "danger" : "neutral"}>{job.status}</Badge>
          <code>{job.command}</code>
        </div>
        <div className="dispatch-job-actions">
          <Button size="sm" variant="ghost" aria-label="Refresh job" onClick={() => void props.reload()}>
            <RefreshCw className="size-3.5" />
          </Button>
          {running ? (
            <Button size="sm" variant="danger" disabled={props.busy} onClick={() => void props.terminate()}>
              <Square className="size-3.5" /> Terminate
            </Button>
          ) : null}
        </div>
        <p className="dispatch-job-meta">
          {job.runnerName ?? job.runnerId}
          {job.resourceId ? ` · ${job.resourceId}` : ""}
          {job.exitCode !== null ? ` · exit ${job.exitCode}` : ""}
        </p>
      </div>
      {props.error ? (
        <p className="dispatch-error" role="alert">
          {props.error}
        </p>
      ) : null}
      <div ref={logRef} className="dispatch-job-log" aria-live="polite" aria-label="Job output">
        {props.lines.length === 0 ? (
          <p>Waiting for output…</p>
        ) : (
          props.lines.map((line) => (
            <div key={line.seq} className={line.stream === "stderr" ? "is-stderr" : undefined}>
              {line.line}
            </div>
          ))
        )}
        {running ? <span className="dispatch-log-cursor" aria-hidden="true" /> : null}
      </div>
      {running ? (
        <div className="dispatch-stdin-form">
          <Input
            value={input}
            placeholder="Feed stdin (Enter sends a line)"
            aria-label="Job standard input"
            className="font-mono text-[12px]"
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") send();
            }}
          />
          <Button size="sm" variant="secondary" disabled={!input} onClick={send}>
            Send
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void props.sendInput({ eof: true })}>
            <ArrowDownToLine className="size-3.5" /> EOF
          </Button>
        </div>
      ) : null}
      {props.inputError ? (
        <p className="dispatch-error" role="alert">
          {props.inputError}
        </p>
      ) : null}
    </div>
  );
}
