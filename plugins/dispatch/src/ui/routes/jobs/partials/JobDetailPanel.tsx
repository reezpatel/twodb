import { useState } from "react";
import { ArrowDownToLine, RefreshCw, Square } from "lucide-react";
import { Alert, Badge, Button, EmptyState, IconButton, Input, Stack, TerminalLog, Text, type BadgeTone } from "@twodb/blocks";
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

const tone = (status: string): BadgeTone => (status === "running" ? "info" : status === "completed" ? "success" : status === "failed" ? "danger" : "neutral");

export function JobDetailPanel(props: JobDetailPanelProps) {
  const [input, setInput] = useState("");
  if (props.error && !props.job) return <Alert tone="danger">{props.error}</Alert>;
  if (!props.job) return <EmptyState title="Loading job…" role="status" />;

  const job = props.job;
  const running = job.status === "running";
  const send = () => {
    if (!input) return;
    void props.sendInput({ data: `${input}\n` });
    setInput("");
  };

  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Stack direction="row" gap="md" align="center" justify="between">
          <Stack direction="row" gap="sm" align="center" grow>
            <Badge tone={tone(job.status)}>{job.status}</Badge>
            <Text as="code" variant="mono" truncate>
              {job.command}
            </Text>
          </Stack>
          <Stack direction="row" gap="sm">
            <IconButton label="Refresh job" onClick={() => void props.reload()}>
              <RefreshCw />
            </IconButton>
            {running ? (
              <Button size="sm" variant="danger" disabled={props.busy} onClick={() => void props.terminate()}>
                <Square /> Terminate
              </Button>
            ) : null}
          </Stack>
        </Stack>
        <Text variant="caption">
          {job.runnerName ?? job.runnerId}
          {job.resourceId ? ` · ${job.resourceId}` : ""}
          {job.exitCode !== null ? ` · exit ${job.exitCode}` : ""}
        </Text>
      </Stack>
      {props.error ? <Alert tone="danger">{props.error}</Alert> : null}
      <TerminalLog lines={props.lines} running={running} ariaLabel="Job output" />
      {running ? (
        <Stack direction="row" gap="sm">
          <Input
            font="mono"
            size="sm"
            value={input}
            placeholder="Feed stdin (Enter sends a line)"
            aria-label="Job standard input"
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") send();
            }}
          />
          <Button size="sm" variant="secondary" disabled={!input} onClick={send}>
            Send
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void props.sendInput({ eof: true })}>
            <ArrowDownToLine /> EOF
          </Button>
        </Stack>
      ) : null}
      {props.inputError ? <Alert tone="danger">{props.inputError}</Alert> : null}
    </Stack>
  );
}
